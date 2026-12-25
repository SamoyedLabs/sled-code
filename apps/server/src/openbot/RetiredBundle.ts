// oxlint-disable effecttsgo/node-builtin-import -- Electron's own fs treats *.asar files as directories and cannot delete them; only original-fs can.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const isFs = (value: unknown): value is typeof NodeFS =>
  typeof value === "object" && value !== null && "createWriteStream" in value;
const originalFs: unknown = process.versions.electron
  ? process.getBuiltinModule("original-fs")
  : undefined;
const rawFs = isFs(originalFs) ? originalFs : NodeFS;

class RetiredBundleError extends Schema.TaggedError<RetiredBundleError>()(
  "OpenbotRetiredBundleError",
  { cause: Schema.Defect() },
) {}

/**
 * Earlier Windows releases unpacked a second copy of the engine into the state directory. It holds
 * nothing but that copy. If an old engine still has it open, the next start tries again.
 */
export const removeRetiredBundle = Effect.fn("RetiredBundle.remove")(
  function* (stateDirectory: string) {
    yield* Effect.tryPromise({
      try: () =>
        rawFs.promises.rm(NodePath.join(stateDirectory, "openbot", "bundled"), {
          recursive: true,
          force: true,
        }),
      catch: (cause) => new RetiredBundleError({ cause }),
    });
  },
  (effect) => Effect.ignore(effect),
);
