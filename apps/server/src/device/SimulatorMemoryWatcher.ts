import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveNodeExecutable } from "@t3tools/shared/nodeRuntime";
import { isCommandAvailable } from "@t3tools/shared/shell";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { SIMSLIM_DEFAULT_PROFILE, simulatorMemoryScript } from "./simulatorMemoryScript.ts";

export const BUNDLED_SIMSLIM_ENV = "T3CODE_BUNDLED_SIMSLIM_EXECUTABLE";

const WATCH_SETTLE_TIMEOUT = Duration.seconds(30);
const WATCH_STABLE_UPTIME_MS = 60_000;
const WATCH_MAX_RESTART_DELAY_MS = 30_000;

const EnsureResult = Schema.Struct({
  ok: Schema.Boolean,
  supported: Schema.optional(Schema.Boolean),
  binary: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
});
const decodeEnsureResult = Schema.decodeUnknownOption(Schema.fromJsonString(EnsureResult));

const WatchEvent = Schema.Struct({
  event: Schema.String,
  udid: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
});
const decodeWatchEvent = Schema.decodeUnknownOption(Schema.fromJsonString(WatchEvent));

export class SimulatorMemoryWatcher extends Context.Reference<{
  readonly sync: (enabled: boolean) => Effect.Effect<void>;
  readonly awaitSettled: (deviceId: string) => Effect.Effect<void>;
  readonly binaryPath: Effect.Effect<string | null>;
  readonly stop: Effect.Effect<void>;
}>("t3/device/SimulatorMemoryWatcher", {
  defaultValue: () => ({
    sync: () => Effect.void,
    awaitSettled: () => Effect.void,
    binaryPath: Effect.succeed(null),
    stop: Effect.void,
  }),
}) {}

const make = Effect.fn("SimulatorMemoryWatcher.make")(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const runner = yield* ProcessRunner.ProcessRunner;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  const hostPlatform = yield* HostProcess.Platform;
  const hostArch = yield* HostProcess.Architecture;
  const parentScope = yield* Scope.Scope;

  const lock = yield* Semaphore.make(1);
  const resolvedBinaryRef = yield* Ref.make<string | null>(null);
  const activeScopeRef = yield* Ref.make<Scope.Closeable | null>(null);
  const slimming = new Map<string, Deferred.Deferred<void>>();

  const bundledBinary = environment[BUNDLED_SIMSLIM_ENV]?.trim() || undefined;
  const watchDisabled =
    Boolean(environment.VITEST) || environment.T3CODE_DISABLE_SIMSLIM_WATCH === "1";

  const clearSlimming = Effect.fn("SimulatorMemoryWatcher.clearSlimming")(function* (
    udid?: string,
  ) {
    if (udid !== undefined) {
      const pending = slimming.get(udid);
      if (pending) {
        slimming.delete(udid);
        yield* Deferred.succeed(pending, undefined).pipe(Effect.ignore);
      }
      return;
    }
    const entries = [...slimming.entries()];
    slimming.clear();
    for (const [, pending] of entries) {
      yield* Deferred.succeed(pending, undefined).pipe(Effect.ignore);
    }
  });

  const handleWatchLine = Effect.fn("SimulatorMemoryWatcher.handleWatchLine")(function* (
    line: string,
  ) {
    const parsed = decodeWatchEvent(line);
    if (Option.isNone(parsed)) {
      yield* Effect.logDebug("SimSlim watcher output", { line });
      return;
    }
    const event = parsed.value;
    if (event.event === "slimming" && event.udid) {
      if (!slimming.has(event.udid)) {
        slimming.set(event.udid, yield* Deferred.make<void>());
      }
      yield* Effect.logDebug("SimSlim watcher slimming simulator", { udid: event.udid });
      return;
    }
    if (
      (event.event === "slimmed" || event.event === "failed" || event.event === "stopped") &&
      event.udid
    ) {
      yield* clearSlimming(event.udid);
      if (event.event === "failed") {
        yield* Effect.logWarning("SimSlim watcher failed to slim simulator", {
          udid: event.udid,
          error: event.error,
        });
      } else {
        yield* Effect.logDebug("SimSlim watcher updated simulator", {
          udid: event.udid,
          event: event.event,
        });
      }
      return;
    }
    yield* Effect.logDebug("SimSlim watcher event", event);
  });

  const ensureBinary = Effect.fn("SimulatorMemoryWatcher.ensureBinary")(function* () {
    const cached = yield* Ref.get(resolvedBinaryRef);
    if (cached && (yield* fs.exists(cached).pipe(Effect.orElseSucceed(() => false)))) {
      return cached;
    }
    const nodePath = yield* resolveNodeExecutable("Local device support", environment).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, hostPlatform),
      Effect.option,
    );
    if (Option.isNone(nodePath)) return null;
    const result = yield* runner
      .run({
        command: nodePath.value,
        args: [
          "-e",
          simulatorMemoryScript({
            baseDir: config.baseDir,
            deviceId: "",
            enabled: true,
            phase: "ensure",
            ...(bundledBinary ? { bundledBinary } : {}),
          }),
        ],
        env: environment,
        timeout: Duration.minutes(2),
        timeoutBehavior: "timedOutResult",
      })
      .pipe(Effect.option);
    if (Option.isNone(result) || result.value.code !== 0) {
      yield* Effect.logWarning("Could not prepare SimSlim binary for simulator watcher", {
        stderr: Option.isSome(result) ? result.value.stderr.slice(-500) : undefined,
      });
      return null;
    }
    const decoded = decodeEnsureResult(result.value.stdout.trim());
    if (Option.isNone(decoded) || !decoded.value.ok || !decoded.value.binary) {
      return null;
    }
    yield* Ref.set(resolvedBinaryRef, decoded.value.binary);
    return decoded.value.binary;
  });

  const runWatchLoop = Effect.fn("SimulatorMemoryWatcher.runWatchLoop")(
    function* (watchScope: Scope.Closeable) {
      const binary = yield* ensureBinary();
      if (!binary) return;
      let restartDelayMs = 0;
      while (true) {
        const currentScope = yield* Ref.get(activeScopeRef);
        if (currentScope !== watchScope) return;
        const attemptScope = yield* Scope.fork(watchScope);
        const startedAt = yield* Clock.currentTimeMillis;
        const exitCode = yield* Effect.gen(function* () {
          const child = yield* spawner
            .spawn(
              ChildProcess.make(binary, ["watch", "--except", SIMSLIM_DEFAULT_PROFILE, "--json"], {
                detached: false,
                shell: false,
                stdout: "pipe",
                stderr: "pipe",
                env: environment,
              }),
            )
            .pipe(Effect.provideService(Scope.Scope, attemptScope));
          yield* Effect.logInfo("SimSlim simulator watcher started", {
            pid: Number(child.pid),
            profile: SIMSLIM_DEFAULT_PROFILE,
          });
          yield* child.stdout.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.map((line) => line.trim()),
            Stream.filter((line) => line.length > 0),
            Stream.runForEach(handleWatchLine),
            Effect.ignoreCause,
            Effect.forkIn(attemptScope),
          );
          yield* child.stderr.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.map((line) => line.trim()),
            Stream.filter((line) => line.length > 0),
            Stream.runForEach((line) => Effect.logDebug("SimSlim watcher stderr", { line })),
            Effect.ignoreCause,
            Effect.forkIn(attemptScope),
          );
          return yield* Effect.result(child.exitCode);
        }).pipe(
          Effect.ensuring(clearSlimming()),
          Effect.ensuring(Scope.close(attemptScope, Exit.void).pipe(Effect.ignore)),
        );
        if ((yield* Ref.get(activeScopeRef)) !== watchScope) return;
        const uptime = (yield* Clock.currentTimeMillis) - startedAt;
        restartDelayMs =
          uptime >= WATCH_STABLE_UPTIME_MS
            ? 1_000
            : restartDelayMs === 0
              ? 1_000
              : Math.min(restartDelayMs * 2, WATCH_MAX_RESTART_DELAY_MS);
        yield* Effect.logWarning("SimSlim simulator watcher exited; restarting", {
          exitCode: exitCode._tag === "Success" ? Number(exitCode.success) : undefined,
          delayMs: restartDelayMs,
        });
        yield* Effect.sleep(Duration.millis(restartDelayMs));
      }
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("SimSlim simulator watcher stopped unexpectedly", { cause }),
    ),
  );

  const stop = lock.withPermit(
    Effect.gen(function* () {
      const existing = yield* Ref.getAndSet(activeScopeRef, null);
      if (existing) {
        yield* Scope.close(existing, Exit.void).pipe(Effect.ignore);
      }
      yield* clearSlimming();
    }),
  );

  const sync = (enabled: boolean) =>
    lock.withPermit(
      Effect.gen(function* () {
        if (!enabled || watchDisabled || hostPlatform !== "darwin" || hostArch !== "arm64") {
          const existing = yield* Ref.getAndSet(activeScopeRef, null);
          if (existing) {
            yield* Scope.close(existing, Exit.void).pipe(Effect.ignore);
          }
          yield* clearSlimming();
          return;
        }
        if ((yield* Ref.get(activeScopeRef)) !== null) return;
        if (
          !(yield* isCommandAvailable("xcrun").pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          ))
        )
          return;
        const watchScope = yield* Scope.fork(parentScope);
        yield* Ref.set(activeScopeRef, watchScope);
        yield* runWatchLoop(watchScope).pipe(Effect.forkIn(watchScope));
      }),
    );

  const awaitSettled = (deviceId: string) =>
    Effect.suspend(() => {
      const pending = slimming.get(deviceId);
      return pending
        ? Deferred.await(pending).pipe(Effect.timeoutOption(WATCH_SETTLE_TIMEOUT), Effect.asVoid)
        : Effect.void;
    });

  const binaryPath = Effect.gen(function* () {
    const cached = yield* Ref.get(resolvedBinaryRef);
    if (cached && (yield* fs.exists(cached).pipe(Effect.orElseSucceed(() => false)))) {
      return cached;
    }
    if (
      bundledBinary &&
      (yield* fs.exists(bundledBinary).pipe(Effect.orElseSucceed(() => false)))
    ) {
      return bundledBinary;
    }
    return null;
  });

  yield* Effect.addFinalizer(() => stop);

  return {
    sync,
    awaitSettled,
    binaryPath,
    stop,
  };
});

export const layer = Layer.effect(SimulatorMemoryWatcher, make());
