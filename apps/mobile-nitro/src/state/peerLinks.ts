import { useAtomValue } from "@effect/atom-react";
import {
  linkableMachines,
  type LinkableMachine,
  offersLinkedEnvironments,
} from "@t3tools/client-runtime/link-request";
import {
  connectLinkedEnvironment,
  type LinkedEnvironmentConnection,
  type LinkedThreadTarget,
} from "@t3tools/client-runtime/linked-thread";
import type { UnsavedLinkedMachine } from "@t3tools/client-runtime/state/new-project-machines";
import {
  createPeerLinkEnvironmentAtoms,
  createThreadHandoffEnvironmentAtoms,
} from "@t3tools/client-runtime/state/peerLinks";
import { createPeerPairingCodeCommand } from "@t3tools/client-runtime/state/peerPairingCode";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Result from "effect/Result";
import { useState } from "react";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { buildPairingUrl } from "../features/settings/pairing.ts";
import { relayEnvironmentDiscovery } from "./cloud.ts";
import {
  connectExpectedPairingUrl,
  environmentPresentations,
  reachesEnvironment,
} from "./environments.ts";
import { appAtomRegistry } from "./registry.ts";
import { environmentServerConfigsAtom } from "./threadList.ts";

export const peerLinkEnvironment = createPeerLinkEnvironmentAtoms(connectionAtomRuntime);
export const threadHandoffEnvironment = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

const mintPairingCode = createPeerPairingCodeCommand(connectionAtomRuntime);

const NO_LINKS = Atom.make(AsyncResult.initial<{ readonly links: ReadonlyArray<never> }>());
const NO_PERMISSION = Atom.make(false);

/** Whether `environmentId` offers links and this app may move its threads over one. */
export function useCanMoveThreads(environmentId: EnvironmentId | null): boolean {
  const permitted = useAtomValue(
    environmentId === null
      ? NO_PERMISSION
      : threadHandoffEnvironment.start.permissionAtom(environmentId),
  );
  return useAtomValue(
    environmentServerConfigsAtom,
    (configs) =>
      permitted &&
      offersLinkedEnvironments(environmentId === null ? undefined : configs.get(environmentId)),
  );
}

/** apps/mobile's useLinkableMachines: the user's other machines, Connect-only ones included. */
export function useLinkableMachines(
  environmentId: EnvironmentId,
  enabled = true,
): ReadonlyArray<LinkableMachine> {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const discovery = useAtomValue(relayEnvironmentDiscovery.stateValueAtom);
  const links = useAtomValue(
    enabled ? peerLinkEnvironment.list({ environmentId, input: {} }) : NO_LINKS,
  );
  if (!enabled) return [];
  return linkableMachines({
    environments: [...presentations.entries()].map(([id, presentation]) => ({
      ...presentation,
      environmentId: id,
    })),
    threadEnvironmentId: environmentId,
    links: AsyncResult.getOrElse(links, () => null)?.links ?? [],
    connect: discovery.environments,
  });
}

export type LinkedEnvironmentConnectState =
  | { readonly phase: "idle" | "connecting" }
  | { readonly phase: "unreachable"; readonly label: string };

/**
 * Connects this app to a machine another environment links to. One step when that environment can
 * get a pairing for this app.
 */
export function pairLinkedMachine({
  environmentId,
  label,
  viaEnvironmentId,
}: UnsavedLinkedMachine): Promise<LinkedEnvironmentConnection> {
  const quiet = { reportFailure: false, reportDefect: false } as const;
  return connectLinkedEnvironment({
    label,
    requestPairing: async () => {
      if (!appAtomRegistry.get(peerLinkEnvironment.pairClient.permissionAtom(viaEnvironmentId))) {
        return null;
      }
      const result = await runAtomCommand(
        appAtomRegistry,
        peerLinkEnvironment.pairClient,
        { environmentId: viaEnvironmentId, input: { environmentId } },
        quiet,
      );
      return result._tag === "Success" ? result.value : null;
    },
    reaches: async (host) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        reachesEnvironment,
        { host, environmentId },
        quiet,
      );
      return result._tag === "Success" && result.value;
    },
    pair: async ({ host, pairingCode }) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        connectExpectedPairingUrl,
        {
          pairingUrl: buildPairingUrl(host, pairingCode),
          expectedEnvironmentId: environmentId,
        },
        quiet,
      );
      return result._tag === "Success";
    },
  });
}

/** `pairLinkedMachine` for the environment `target` lives in, with its progress. */
export function useConnectLinkedEnvironment(target: LinkedThreadTarget) {
  const [state, setState] = useState<LinkedEnvironmentConnectState>({ phase: "idle" });
  const connect = async () => {
    setState({ phase: "connecting" });
    const outcome = await pairLinkedMachine(target);
    setState(
      outcome.type === "unreachable"
        ? { phase: "unreachable", label: outcome.label }
        : { phase: "idle" },
    );
    return outcome;
  };
  return { state, connect };
}

/**
 * A fresh pairing code minted on `environmentId` with this client's session there, for linking
 * with `access`. Fails with `PeerPairingCodeError` when the session may not create one.
 */
export async function mintPairingCodeOn(
  environmentId: EnvironmentId,
  access: AuthMcpClientAccess,
): Promise<Result.Result<string, unknown>> {
  const result = await runAtomCommand(
    appAtomRegistry,
    mintPairingCode,
    { environmentId, input: access },
    { reportFailure: false },
  );
  return result._tag === "Success"
    ? Result.succeed(result.value)
    : Result.fail(squashAtomCommandFailure(result));
}
