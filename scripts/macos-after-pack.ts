import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeModule from "node:module";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

interface AfterPackContext {
  readonly appOutDir: string;
  readonly arch: number;
  readonly packager: {
    readonly appInfo: { readonly macBundleIdentifier: string; readonly productFilename: string };
  };
}

const require = NodeModule.createRequire(import.meta.url);
const prepareServerCompileCache: (
  context: AfterPackContext,
) => Promise<void> = require("./prepare-server-compile-cache.cjs");
const shareOpenbotElectron: (
  app: string,
  options: { readonly arch: string },
) => boolean = require("./share-openbot-electron.cjs");
const {
  setAppUuids,
}: { setAppUuids: (app: string, appId: string) => void } = require("./macos-app-uuid.cjs");

// electron-builder's Arch enum.
const ARCH_NAMES = ["ia32", "x64", "armv7l", "arm64", "universal"] as const;

// A fixed mtime keeps an unchanged loose asset's ZIP entry byte-identical across builds,
// so the Mac updater can reuse it instead of downloading it again.
// Seconds since the epoch, as `utimes` takes them.
const assetModifiedTime = Date.UTC(2000, 0, 1, 12) / 1000;

class UnpackedAssetsSymlinkError extends Schema.TaggedError<UnpackedAssetsSymlinkError>()(
  "UnpackedAssetsSymlinkError",
  { path: Schema.String },
) {
  override get message() {
    return `Unexpected symlink in unpacked client assets: ${this.path}`;
  }
}

class ServerCompileCacheError extends Schema.TaggedError<ServerCompileCacheError>()(
  "ServerCompileCacheError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Preparing the server compile cache failed";
  }
}

class ShareOpenbotElectronError extends Schema.TaggedError<ShareOpenbotElectronError>()(
  "ShareOpenbotElectronError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Moving OpenBot onto the app's Electron failed";
  }
}

class AppUuidError extends Schema.TaggedError<AppUuidError>()("AppUuidError", {
  cause: Schema.Defect(),
}) {
  override get message() {
    return "Giving the app its own executable UUIDs failed";
  }
}

const pinUnpackedAssetTimes = Effect.fn("pinUnpackedAssetTimes")(function* (
  context: AfterPackContext,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const assets = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    "Contents/Resources/app.asar.unpacked/apps/server/dist/client/assets",
  );
  const actual = yield* fs
    .realPath(assets)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined));
  if (actual === undefined) return;
  const expected = path.join(
    yield* fs.realPath(context.appOutDir),
    path.relative(context.appOutDir, assets),
  );
  // Never follow a staged link out of the build tree.
  if (actual !== expected) return yield* new UnpackedAssetsSymlinkError({ path: assets });
  for (const entry of yield* fs.readDirectoryEntries(actual)) {
    // Directory entries report symlinks as their own type, so `utimes` only touches regular files.
    if (entry.type === "File") {
      yield* fs.utimes(path.join(actual, entry.name), assetModifiedTime, assetModifiedTime);
    }
  }
});

const afterPackEffect = Effect.fn("macosAfterPack")(function* (context: AfterPackContext) {
  yield* pinUnpackedAssetTimes(context);
  yield* Effect.tryPromise({
    try: () => prepareServerCompileCache(context),
    catch: (cause) => new ServerCompileCacheError({ cause }),
  });
  const path = yield* Path.Path;
  const { macBundleIdentifier, productFilename } = context.packager.appInfo;
  const app = path.join(context.appOutDir, `${productFilename}.app`);
  // Before the UUIDs: this copies Sled's executables, and OpenBot must not get Sled's UUIDs.
  yield* Effect.try({
    try: () => shareOpenbotElectron(app, { arch: ARCH_NAMES[context.arch] ?? "arm64" }),
    catch: (cause) => new ShareOpenbotElectronError({ cause }),
  });
  // Last, because macOS kills the edited executables until they are signed again. Only private
  // builds always are.
  if (yield* Config.Boolean("T3CODE_DESKTOP_PRIVATE_BUILD").pipe(Config.withDefault(false))) {
    yield* Effect.try({
      try: () => setAppUuids(app, macBundleIdentifier),
      catch: (cause) => new AppUuidError({ cause }),
    });
  }
});

export default function afterPack(context: AfterPackContext): Promise<void> {
  return afterPackEffect(context).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
}
