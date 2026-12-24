import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { hasClaudeInChromeExtension } from "./ClaudeChrome.ts";

const EXTENSION = "Extensions/fcoeoabgfenejglbffodgkkbkcdhcgfn";

const onMac = (home: string) =>
  hasClaudeInChromeExtension({ platform: "darwin", home, environment: {} }).pipe(
    // macOS can block these reads forever, so the server itself must never make them.
    Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({})),
  );

describe("hasClaudeInChromeExtension on macOS", () => {
  it.effect.each([
    "Google/Chrome/Default",
    "BraveSoftware/Brave-Browser/Profile 1",
    "com.operasoftware.Opera",
  ])("finds the extension in %s", (profile) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-claude-chrome-" });
      const profileDir = path.join(home, "Library/Application Support", profile);
      yield* fileSystem.makeDirectory(path.join(profileDir, "Extensions/another-extension"), {
        recursive: true,
      });
      assert.isFalse(yield* onMac(home));
      yield* fileSystem.makeDirectory(path.join(profileDir, EXTENSION));
      assert.isTrue(yield* onMac(home));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("gives up when macOS never answers the read", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const blocked = ChildProcessSpawner.make(() =>
        spawner.spawn(ChildProcess.make("/bin/sleep", ["60"])),
      );
      const found = yield* onMac("/nonexistent").pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, blocked),
        Effect.timeout("10 seconds"),
      );
      assert.isFalse(found);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
