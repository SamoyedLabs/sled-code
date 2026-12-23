// oxlint-disable effecttsgo/node-builtin-import -- Unpacking needs Electron's unpatched fs, which Effect's FileSystem cannot use.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeStreamPromises from "node:stream/promises";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { openZipArchive } from "../zipArchive.ts";

/**
 * Windows ships OpenBot as one archive, because installing thousands of loose files makes every
 * desktop update slow. It is unpacked once per archive, the first time hosting starts.
 */
export interface BundledRuntimeArchive {
  readonly archivePath: string;
  readonly sha256: string;
  readonly size: number;
  /** Holds one directory per unpacked archive. */
  readonly root: string;
  readonly key: string;
  readonly executablePath: string;
}

const ROOT_NAME = "OpenBot";
const EXECUTABLE = "OpenBot.exe";
const REQUIRED_FILES = [EXECUTABLE, NodePath.join("resources", "app.asar")];
const MAX_ENTRIES = 100_000;
const MAX_ENTRY_BYTES = 2_147_483_648;
const MAX_TOTAL_BYTES = 8_589_934_592;

// The packaged server runs in Electron, whose fs treats any *.asar file as a directory: it cannot
// write, stat or delete OpenBot's app.asar. Electron exposes the real fs as original-fs.
const isFs = (value: unknown): value is typeof NodeFS =>
  typeof value === "object" && value !== null && "createWriteStream" in value;
const originalFs: unknown = process.versions.electron
  ? process.getBuiltinModule("original-fs")
  : undefined;
const rawFs = isFs(originalFs) ? originalFs : NodeFS;

const Manifest = Schema.Struct({
  archive: Schema.Struct({
    name: Schema.Literal("OpenBot.zip"),
    size: Schema.Int,
    sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
    executable: Schema.Literal(`${ROOT_NAME}/${EXECUTABLE}`),
  }),
});
const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest));

export class BundledRuntimeError extends Schema.TaggedError<BundledRuntimeError>()(
  "OpenbotBundledRuntimeError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "The bundled Openbot runtime could not be unpacked.";
  }
}
const fail = (cause: unknown) => new BundledRuntimeError({ cause });
const attempt = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: fail });
const removeTree = (path: string) =>
  attempt(() => rawFs.promises.rm(path, { recursive: true, force: true }));

/** Read where the archive unpacks to, without unpacking it. */
export const describe = Effect.fn("BundledRuntime.describe")(function* (
  archivePath: string,
  stateDirectory: string,
) {
  const manifestPath = NodePath.join(NodePath.dirname(archivePath), "runtime-manifest.json");
  const { archive } = yield* attempt(() => rawFs.promises.readFile(manifestPath, "utf8")).pipe(
    Effect.flatMap((text) => decodeManifest(text).pipe(Effect.mapError(fail))),
  );
  const root = NodePath.join(stateDirectory, "openbot", "bundled");
  // A short key leaves room for OpenBot's deepest paths under the 260-character Windows limit.
  const key = archive.sha256.slice(0, 16);
  return {
    archivePath,
    sha256: archive.sha256,
    size: archive.size,
    root,
    key,
    executablePath: NodePath.join(root, key, ROOT_NAME, EXECUTABLE),
  } satisfies BundledRuntimeArchive;
});

const isComplete = (directory: string) =>
  attempt(() =>
    Promise.all(
      REQUIRED_FILES.map((file) => rawFs.promises.stat(NodePath.join(directory, ROOT_NAME, file))),
    ),
  ).pipe(
    Effect.map((files) => files.every((file) => file.isFile() && file.size > 0)),
    Effect.orElseSucceed(() => false),
  );

const verifyArchive = Effect.fn("BundledRuntime.verifyArchive")(function* (
  archive: BundledRuntimeArchive,
) {
  const hash = NodeCrypto.createHash("sha256");
  yield* attempt((signal) =>
    NodeStreamPromises.pipeline(rawFs.createReadStream(archive.archivePath), hash, { signal }),
  );
  if (hash.digest("hex") !== archive.sha256) return yield* fail(new Error("archive-integrity"));
});

const extract = Effect.fn("BundledRuntime.extract")(function* (
  archivePath: string,
  destination: string,
) {
  const archive = yield* openZipArchive(archivePath, (_detail, cause) => fail(cause));
  if (archive.entryCount > MAX_ENTRIES) return yield* fail(new Error("archive-entries"));
  let total = 0;
  for (;;) {
    const entry = yield* archive.next;
    if (!entry) return;
    const name = entry.fileName;
    total += entry.uncompressedSize;
    if (
      !name.startsWith(`${ROOT_NAME}/`) ||
      name.includes("\\") ||
      name.split("/").some((part) => part === ".." || part === ".") ||
      entry.uncompressedSize > MAX_ENTRY_BYTES ||
      total > MAX_TOTAL_BYTES
    )
      return yield* fail(new Error("archive-member"));
    const target = NodePath.join(destination, name);
    const isDirectory = name.endsWith("/");
    yield* attempt(() =>
      rawFs.promises.mkdir(isDirectory ? target : NodePath.dirname(target), { recursive: true }),
    );
    if (isDirectory) continue;
    yield* archive.streamEntry(entry).pipe(
      Effect.flatMap((readable) =>
        attempt((signal) =>
          NodeStreamPromises.pipeline(readable, rawFs.createWriteStream(target, { flags: "wx" }), {
            signal,
          }),
        ),
      ),
      Effect.scoped,
    );
  }
}, Effect.scoped);

// Antivirus scans can briefly hold new files open on Windows.
const whileBusy = { times: 20, schedule: Schedule.spaced("250 millis") };

/** Unpack the archive unless a complete copy is already there. */
export const ensure = Effect.fn("BundledRuntime.ensure")(function* (
  archive: BundledRuntimeArchive,
) {
  const directory = NodePath.join(archive.root, archive.key);
  if (yield* isComplete(directory)) return;
  yield* Effect.logInfo("Unpacking the bundled Openbot runtime.", { directory });
  yield* attempt(() => rawFs.promises.mkdir(archive.root, { recursive: true, mode: 0o700 }));
  // Everything here is a copy of an archive. Free older copies and interrupted unpacks first.
  const stale = yield* attempt(() => rawFs.promises.readdir(archive.root));
  yield* Effect.forEach(
    stale.filter((name) => name !== archive.key),
    (name) => removeTree(NodePath.join(archive.root, name)).pipe(Effect.ignore),
    { discard: true },
  );
  yield* verifyArchive(archive);
  yield* Effect.acquireUseRelease(
    attempt(() => rawFs.promises.mkdtemp(NodePath.join(archive.root, ".unpack-"))),
    Effect.fn("BundledRuntime.unpack")(function* (temporary) {
      yield* extract(archive.archivePath, temporary);
      if (!(yield* isComplete(temporary))) return yield* fail(new Error("archive-incomplete"));
      // Only a finished copy ever gets the final name.
      yield* removeTree(directory).pipe(Effect.retry(whileBusy));
      yield* attempt(() => rawFs.promises.rename(temporary, directory)).pipe(
        Effect.retry(whileBusy),
      );
    }),
    (temporary) => removeTree(temporary).pipe(Effect.ignore),
  );
});
