// oxlint-disable effecttsgo/node-builtin-import -- Intercepts the spawn electron-updater requires natively.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Path from "effect/Path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { autoUpdater } from "electron-updater";
import type * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";
import { vi } from "vite-plus/test";

// electron-updater requires Electron natively, outside vi.mock's reach, and builds its
// autoUpdater singleton as soon as it is imported.
const nativeUpdater = vi.hoisted(() => {
  const NodeModule = process.getBuiltinModule("node:module");
  const NodeEvents = process.getBuiltinModule("node:events");
  const require = NodeModule.createRequire(import.meta.url);
  const electronPath = NodeModule.createRequire(require.resolve("electron-updater")).resolve(
    "electron",
  );
  const electronModule = new NodeModule.Module(electronPath);
  electronModule.filename = electronPath;
  electronModule.loaded = true;
  electronModule.exports = {
    app: {
      getVersion: () => "1.0.0",
      getName: () => "T3 Code",
      isPackaged: true,
      quit: () => undefined,
      once: () => undefined,
    },
    autoUpdater: new NodeEvents.EventEmitter(),
  };
  require.cache[electronPath] = electronModule;
  return electronModule.exports.autoUpdater as InstanceType<typeof NodeEvents.EventEmitter>;
});

import * as ElectronUpdater from "./ElectronUpdater.ts";

const childProcess = NodeModule.createRequire(import.meta.url)("node:child_process") as {
  spawn: (
    command: string,
    args: ReadonlyArray<string>,
    options: NodeChildProcess.SpawnOptions,
  ) => NodeChildProcess.ChildProcess;
};

describe("ElectronUpdater download", () => {
  const setup = () => {
    const closeAllConnections = vi.fn(() => Promise.resolve());
    vi.spyOn(autoUpdater, "netSession", "get").mockReturnValue({
      closeAllConnections,
    } as unknown as typeof autoUpdater.netSession);
    const attempts: Array<{ finish: () => void; cancelled: () => boolean }> = [];
    vi.spyOn(autoUpdater, "downloadUpdate").mockImplementation(
      (token) =>
        new Promise((resolve, reject) => {
          let cancelled = false;
          token!.once("cancel", () => {
            cancelled = true;
            reject(new Error("cancelled"));
          });
          attempts.push({ finish: () => resolve([]), cancelled: () => cancelled });
        }),
    );
    const progress = (transferred: number, percent = 10) =>
      autoUpdater.emit("download-progress", {
        transferred,
        percent,
        total: 100_000_000,
        delta: 0,
        bytesPerSecond: 0,
      });
    return { attempts, closeAllConnections, progress };
  };

  it.effect("moves a crawling download to a new connection, then lets a slow link finish", () =>
    Effect.gen(function* () {
      const { attempts, closeAllConnections, progress } = setup();
      const updater = yield* ElectronUpdater.ElectronUpdater;
      const listeners = autoUpdater.listenerCount("download-progress");
      const download = yield* updater.downloadUpdate.pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      for (const restarts of [1, 2]) {
        progress(1_000);
        yield* TestClock.adjust("10 seconds");
        progress(400_000);
        assert.lengthOf(attempts, restarts);
        yield* TestClock.adjust("10 seconds");
        yield* Effect.promise(() => vi.waitFor(() => assert.lengthOf(attempts, restarts + 1)));
        assert.isTrue(attempts[restarts - 1]!.cancelled());
        assert.equal(closeAllConnections.mock.calls.length, restarts);
      }
      progress(1_000);
      yield* TestClock.adjust("10 minutes");
      assert.lengthOf(attempts, 3);
      assert.isFalse(attempts[2]!.cancelled());
      attempts[2]!.finish();
      yield* Fiber.join(download);
      assert.equal(autoUpdater.listenerCount("download-progress"), listeners);
    }).pipe(
      Effect.provide(ElectronUpdater.layer),
      Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())),
    ),
  );

  it.effect("leaves a healthy download alone, including while it is verified", () =>
    Effect.gen(function* () {
      const { attempts, closeAllConnections, progress } = setup();
      const updater = yield* ElectronUpdater.ElectronUpdater;
      const download = yield* updater.downloadUpdate.pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      progress(0);
      yield* TestClock.adjust("10 seconds");
      progress(60_000_000, 60);
      yield* TestClock.adjust("10 seconds");
      // A failed partial download starts over with the whole file.
      progress(1_000_000, 1);
      yield* TestClock.adjust("20 seconds");
      progress(100_000_000, 100);
      yield* TestClock.adjust("5 minutes");
      attempts[0]!.finish();
      yield* Fiber.join(download);
      assert.lengthOf(attempts, 1);
      assert.equal(closeAllConnections.mock.calls.length, 0);
      const { app } = autoUpdater as unknown as {
        readonly app: { readonly baseCachePath: string };
      };
      assert.match(app.baseCachePath, /[\\/]sled-code$/);
    }).pipe(
      Effect.provide(ElectronUpdater.layer),
      Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())),
    ),
  );
});

describe.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
  "ElectronUpdater macOS install",
  () => {
    it.effect(
      "retries a failed macOS install without fetching the staged archive again and stages a replacement",
      () =>
        Effect.gen(function* () {
          const updater = yield* ElectronUpdater.ElectronUpdater;
          autoUpdater.logger = null;
          yield* updater.setAutoInstallOnAppQuit(false);
          const checkForUpdates = vi
            .fn(() => nativeUpdater.emit("update-downloaded"))
            .mockImplementationOnce(() =>
              nativeUpdater.emit("error", new Error("Local feed unavailable")),
            );
          const quitAndInstall = vi.fn().mockImplementationOnce(() => {
            nativeUpdater.emit("error", new Error("Installer refused to relaunch"));
          });
          Object.assign(nativeUpdater, { checkForUpdates, quitAndInstall });
          const before = nativeUpdater.listenerCount("update-downloaded");
          const failure = yield* Effect.flip(updater.prepareInstall);
          assert.equal(failure._tag, "ElectronUpdaterQuitAndInstallError");
          assert.equal(nativeUpdater.listenerCount("update-downloaded"), before);
          assert.equal(quitAndInstall.mock.calls.length, 0);
          checkForUpdates.mockClear();
          checkForUpdates.mockImplementationOnce(() => true);
          const slow = yield* updater.prepareInstall.pipe(Effect.flip, Effect.forkChild);
          yield* TestClock.adjust("45 seconds");
          assert.equal((yield* Fiber.join(slow))._tag, "ElectronUpdaterQuitAndInstallError");
          const retry = yield* updater.prepareInstall.pipe(
            Effect.forkChild({ startImmediately: true }),
          );
          assert.equal(checkForUpdates.mock.calls.length, 1);
          nativeUpdater.emit("update-downloaded");
          yield* Fiber.join(retry);
          assert.equal(nativeUpdater.listenerCount("update-downloaded"), before);
          assert.equal(quitAndInstall.mock.calls.length, 0);
          const onError = vi.fn();
          yield* updater.on("error", onError);
          const install = updater.quitAndInstall({ isSilent: true, isForceRunAfter: true });
          yield* install;
          assert.equal(onError.mock.calls.length, 1);

          yield* updater.prepareInstall;
          yield* install;
          assert.equal(checkForUpdates.mock.calls.length, 1);
          assert.equal(quitAndInstall.mock.calls.length, 2);

          autoUpdater.emit("update-downloaded", {
            version: "1.0.2",
            downloadedFile: "/cache/update.zip",
            files: [],
            path: "update.zip",
            sha512: "test",
            releaseDate: "2026-12-14T00:00:00Z",
          });
          yield* updater.prepareInstall;
          assert.equal(checkForUpdates.mock.calls.length, 2);
        }).pipe(Effect.provide(ElectronUpdater.layer)),
    );
  },
);

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
  "ElectronUpdater AppImage install",
  () => {
    it.live("relaunches the installed AppImage without the updating process's descriptors", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-appimage-install-" });
        const appImagePath = path.join(dir, "T3-Code.AppImage");
        const stagedPath = path.join(dir, "T3-Code-1.0.1.AppImage");
        const fdReportPath = path.join(dir, "relaunched-fds.txt");
        yield* fileSystem.writeFileString(appImagePath, "old AppImage");
        yield* fileSystem.writeFileString(
          stagedPath,
          `#!/bin/sh\nls /proc/self/fd > '${fdReportPath}'\n`,
        );
        yield* fileSystem.chmod(stagedPath, 0o755);

        yield* Effect.acquireRelease(
          Effect.sync(() => vi.stubEnv("APPIMAGE", appImagePath)),
          () => Effect.sync(() => vi.unstubAllEnvs()),
        );

        autoUpdater.logger = null;
        Object.assign(autoUpdater, {
          downloadedUpdateHelper: {
            file: stagedPath,
            downloadedFileInfo: { isAdminRightsRequired: false },
          },
        });

        // Electron's main process holds the AppImage runtime's keepalive pipe and some
        // Chromium files without O_CLOEXEC. Node cannot hold such a descriptor, so the
        // relaunch runs with fd 7 opened that way to stand in for them.
        const relaunched = yield* Deferred.make<void>();
        const realSpawn = childProcess.spawn;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            childProcess.spawn = (command, args, options) => {
              const child = realSpawn(
                "bash",
                ["-c", 'exec 7</dev/null; exec "$@"', "leaky-parent", command, ...args],
                options,
              );
              child.once("exit", () => Deferred.doneUnsafe(relaunched, Effect.void));
              return child;
            };
            NodeModule.syncBuiltinESMExports();
          }),
          () =>
            Effect.sync(() => {
              childProcess.spawn = realSpawn;
              NodeModule.syncBuiltinESMExports();
            }),
        );

        const electronUpdater = yield* ElectronUpdater.ElectronUpdater;
        yield* electronUpdater.quitAndInstall({ isSilent: true, isForceRunAfter: true });
        yield* Deferred.await(relaunched);

        const descriptors = (yield* fileSystem.readFileString(fdReportPath)).trim().split("\n");
        assert.notInclude(
          descriptors,
          "7",
          `relaunched AppImage inherited the updating process's fd 7 (open fds: ${descriptors.join(" ")})`,
        );
      }).pipe(Effect.provide([ElectronUpdater.layer, NodeServices.layer])),
    );
  },
);
