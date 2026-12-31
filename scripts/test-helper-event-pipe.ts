#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const decodeEvent = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({
        type: Schema.Literal("ready"),
        synthetic: Schema.Literal(true),
        nativeTransportReady: Schema.Literal(true),
        port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
      }),
      Schema.Struct({
        type: Schema.Literal("permissions"),
        screenRecording: Schema.Boolean,
        accessibility: Schema.Boolean,
      }),
    ]),
  ),
);

class HelperCheckError extends Schema.TaggedError<HelperCheckError>()("HelperCheckError", {
  message: Schema.String,
}) {}

export const checkHelper = Effect.fn("checkHelper")(function* (
  helper: string,
  stop: "quit" | "eof",
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const home = yield* fs.makeTempDirectoryScoped();
  const commands = yield* Queue.unbounded<string, Cause.Done>();
  const child = yield* spawner.spawn(
    ChildProcess.make(helper, ["--synthetic"], {
      env: { HOME: home, TMPDIR: home, PATH: "/usr/bin:/bin", T3_REMOTE_EVENTS_FD: "3" },
      extendEnv: false,
      stdin: Stream.encodeText(Stream.fromQueue(commands)),
      stdout: "ignore",
      stderr: "ignore",
      additionalFds: { fd3: { type: "output" } },
      forceKillAfter: "2 seconds",
    }),
  );
  let ready = false;
  let permissions = false;
  yield* child.getOutputFd(3).pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach(
      Effect.fnUntraced(function* (line) {
        const invalid = new HelperCheckError({ message: "Unexpected native helper event" });
        if (!line.startsWith("T3RD ")) return yield* invalid;
        const event = yield* decodeEvent(line.slice(5)).pipe(Effect.mapError(() => invalid));
        if (event.type === "ready" && !ready) {
          ready = true;
          yield* Queue.offer(commands, "agent-lifecycle persistent\npermission-status\n");
        } else if (event.type === "permissions" && ready && !permissions) {
          permissions = true;
          if (stop === "quit") yield* Queue.offer(commands, "quit\n");
          else yield* Queue.end(commands);
        } else {
          return yield* invalid;
        }
      }),
    ),
  );
  const code = yield* child.exitCode;
  if (!permissions || code !== 0) {
    return yield* new HelperCheckError({
      message: `Native helper failed during ${stop} (exit ${code})`,
    });
  }
  yield* Effect.log(`Native helper passed readiness, permission status and ${stop}`);
});

const command = Command.make(
  "test-helper-event-pipe",
  { helper: Flag.String("helper") },
  ({ helper }) =>
    Effect.forEach(
      ["quit", "eof"] as const,
      (stop) => checkHelper(helper, stop).pipe(Effect.scoped, Effect.timeout("15 seconds")),
      { discard: true },
    ),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
