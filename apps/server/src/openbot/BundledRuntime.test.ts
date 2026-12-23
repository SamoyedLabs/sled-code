// oxlint-disable effecttsgo/node-builtin-import -- Real archives and files exercise unpacking.
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as BundledRuntime from "./BundledRuntime.ts";
import * as ManagedHost from "./ManagedHost.ts";
import { zip } from "./fixtures/zip.ts";

const members = [
  { name: "OpenBot/OpenBot.exe", data: "engine executable" },
  { name: "OpenBot/resources/app.asar", data: "engine code" },
];

const fixture = Effect.fn("test.bundledRuntimeFixture")(function* (
  entries: ReadonlyArray<{ name: string; data: string }> = members,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "sled-bundled-runtime-" });
  const state = path.join(home, "state");
  const write = Effect.fn("test.writeArchive")(function* (
    name: string,
    contents: ReadonlyArray<{ name: string; data: string }>,
  ) {
    const directory = path.join(home, name);
    const bytes = zip(contents);
    yield* fs.makeDirectory(directory, { recursive: true });
    yield* fs.writeFile(path.join(directory, "OpenBot.zip"), bytes);
    yield* fs.writeFileString(
      path.join(directory, "runtime-manifest.json"),
      JSON.stringify({
        version: 1,
        archive: {
          name: "OpenBot.zip",
          size: bytes.length,
          sha256: NodeCrypto.createHash("sha256").update(bytes).digest("hex"),
          executable: "OpenBot/OpenBot.exe",
        },
      }),
    );
    return yield* BundledRuntime.describe(path.join(directory, "OpenBot.zip"), state);
  });
  return { fs, path, write, archive: yield* write("install", entries) };
});

describe("BundledRuntime", () => {
  it.effect("unpacks once, then reuses the finished copy", () =>
    Effect.gen(function* () {
      const { fs, archive } = yield* fixture();
      expect(yield* fs.exists(archive.root)).toBe(false);
      yield* BundledRuntime.ensure(archive);
      expect(yield* fs.readFileString(archive.executablePath)).toBe("engine executable");
      expect(yield* fs.readDirectory(archive.root)).toEqual([archive.key]);
      // A second start must not need the archive again.
      yield* fs.remove(archive.archivePath);
      yield* BundledRuntime.ensure(archive);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("replaces older copies and interrupted unpacks after an update", () =>
    Effect.gen(function* () {
      const { fs, path, write, archive } = yield* fixture();
      yield* BundledRuntime.ensure(archive);
      yield* fs.makeDirectory(path.join(archive.root, ".unpack-interrupted"));
      const updated = yield* write("updated", [
        { name: "OpenBot/OpenBot.exe", data: "newer executable" },
        { name: "OpenBot/resources/app.asar", data: "newer code" },
      ]);
      yield* BundledRuntime.ensure(updated);
      expect(yield* fs.readDirectory(archive.root)).toEqual([updated.key]);
      expect(yield* fs.readFileString(updated.executablePath)).toBe("newer executable");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("repairs a copy that lost its executable", () =>
    Effect.gen(function* () {
      const { fs, archive } = yield* fixture();
      yield* BundledRuntime.ensure(archive);
      yield* fs.remove(archive.executablePath);
      yield* BundledRuntime.ensure(archive);
      expect(yield* fs.readFileString(archive.executablePath)).toBe("engine executable");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves nothing behind when the archive is damaged, incomplete or unsafe", () =>
    Effect.gen(function* () {
      const { fs, write, archive } = yield* fixture();
      const bytes = yield* fs.readFile(archive.archivePath);
      yield* fs.writeFile(archive.archivePath, bytes.slice(0, -1));
      const incomplete = yield* write("incomplete", members.slice(0, 1));
      const unsafe = yield* write("unsafe", [...members, { name: "Other/file", data: "outside" }]);
      for (const broken of [archive, incomplete, unsafe]) {
        const error = yield* BundledRuntime.ensure(broken).pipe(Effect.flip);
        expect(error).toBeInstanceOf(BundledRuntime.BundledRuntimeError);
        expect(yield* fs.readDirectory(broken.root)).toEqual([]);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("is unpacked by the host before launch, and a failure is reported as filesystem", () =>
    Effect.gen(function* () {
      const { fs, path, archive } = yield* fixture();
      yield* fs.writeFileString(archive.archivePath, "damaged");
      const host = yield* ManagedHost.ManagedHost.pipe(
        Effect.flatMap((service) =>
          Effect.gen(function* () {
            const error = yield* service.start.pipe(Effect.flip);
            return { error, status: yield* service.getStatus };
          }),
        ),
        Effect.provide(
          ManagedHost.layer({
            executablePath: archive.executablePath,
            bundledArchive: archive,
            userDataDirectory: path.join(archive.root, "../profile"),
            agentRoot: path.join(archive.root, "../agents"),
            serverName: "Sled bots",
            ownerSecret: "fixture-secret",
          }),
        ),
      );
      expect(host.error.reason).toBe("filesystem");
      expect(host.status).toEqual({ status: "failed", reason: "filesystem" });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
