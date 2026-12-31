import type { RemoteDesktopStatus } from "@t3tools/contracts/remoteDesktop";
import { AuthDesktopOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentRpcUnavailableError, isLostTransportCause } from "../rpc/client.ts";
import type { DesktopSessionDependencies } from "./RemoteDesktopSession.ts";
import { createEnvironmentSessionAtoms, sessionDeniesScope } from "../state/session.ts";
import {
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "../state/runtime.ts";

/** What keeps a reachable computer from being controlled, all of it fixed on that computer. */
export type DesktopSetup = "access" | "off" | "permissions" | "update";

function desktopSetup(status: RemoteDesktopStatus): DesktopSetup | null {
  if (!status.available || !status.enabled || !status.remoteEnabled || !status.internetEnabled)
    return "off";
  if (
    status.permissions &&
    (!status.permissions.screenRecording || !status.permissions.accessibility)
  )
    return "permissions";
  return status.rtpFingerprint ? null : "update";
}

export function createRemoteDesktopCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const sessions = createEnvironmentSessionAtoms(runtime);
  const commands = {
    restart: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:remote-desktop:restart",
      tag: WS_METHODS.remoteDesktopRestart,
    }),
    status: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:remote-desktop:status",
      tag: WS_METHODS.remoteDesktopStatus,
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:remote-desktop:start",
      tag: WS_METHODS.remoteDesktopStart,
    }),
    renew: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:remote-desktop:renew",
      tag: WS_METHODS.remoteDesktopRenew,
    }),
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:remote-desktop:stop",
      tag: WS_METHODS.remoteDesktopStop,
    }),
  };
  function bind(registry: AtomRegistry.AtomRegistry): DesktopSessionDependencies["rpc"] {
    async function run<W extends { readonly environmentId: EnvironmentId }, A, Failure>(
      command: AtomCommand<W, A, Failure>,
      input: W,
    ) {
      const result = await runAtomCommand(registry, command, input, {
        reportFailure: false,
        reportDefect: false,
      });
      if (result._tag === "Failure")
        // A call cut off with the socket is no verdict on the desktop session, which can outlast it.
        throw isLostTransportCause(result.cause)
          ? new EnvironmentRpcUnavailableError({
              environmentId: input.environmentId,
              message: "The connection closed before the computer replied.",
            })
          : squashAtomCommandFailure(result);
      return result.value;
    }
    return {
      status: (environmentId, includeSources) =>
        run(commands.status, {
          environmentId,
          input: includeSources ? { includeSources: true } : {},
        }),
      start: (environmentId, input) => run(commands.start, { environmentId, input }),
      renew: (environmentId, input) => run(commands.renew, { environmentId, input }),
      restart: (environmentId, input) => run(commands.restart, { environmentId, input }),
      stop: async (environmentId, input) => {
        await run(commands.stop, { environmentId, input });
      },
    };
  }
  /** Whether this device can open the computer with Sled Stream right now. */
  async function ready(registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) {
    if (!registry.get(commands.start.permissionAtom(environmentId))) return false;
    try {
      return desktopSetup(await bind(registry).status(environmentId)) === null;
    } catch {
      return false;
    }
  }
  /** What a list of computers shows of one, read as the list opens. Null when it didn't answer. */
  const hostAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      if (
        sessionDeniesScope(get(sessions.sessionStateAtom(environmentId)), AuthDesktopOperateScope)
      )
        return Effect.succeed({ setup: "access" as const, still: null });
      if (!get(commands.start.permissionAtom(environmentId))) return Effect.succeed(null);
      const input = { environmentId, input: { includePicture: true } };
      return Effect.gen(function* () {
        const result = yield* Effect.promise(() =>
          runAtomCommand(get.registry, commands.status, input, {
            reportFailure: false,
            reportDefect: false,
          }),
        );
        if (result._tag === "Failure") return null;
        const { picture } = result.value;
        const at = DateTime.formatIso(yield* DateTime.now);
        return {
          setup: desktopSetup(result.value),
          still: picture ? { jpeg: picture, at } : null,
        };
      });
    }).pipe(Atom.setIdleTTL("15 seconds"), Atom.withLabel(`remote-desktop:host:${environmentId}`)),
  );
  return { ...commands, bind, ready, hostAtom };
}
