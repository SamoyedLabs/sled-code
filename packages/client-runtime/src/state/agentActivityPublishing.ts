import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { executeConnectedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";
import { createEnvironmentCommand, runAtomCommand } from "./runtime.ts";

const PREFERENCES_TIMEOUT_MS = 8_000;

/**
 * A phone gets nothing from a host that does not publish agent activity, and that switch lives on
 * the host. These let a phone see which hosts stay silent and turn them on from where it is.
 */
export function createAgentActivityPublishing<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
  serverConfigsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, ServerConfig>>,
) {
  // A host only describes itself when it connects, so a later change is kept against that description.
  const turnedOnAtom = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig["environment"]>>(
    new Map(),
  ).pipe(Atom.keepAlive, Atom.withLabel("agent-activity-publishing:turned-on"));

  const silentHostsAtom = Atom.make((get) => {
    const turnedOn = get(turnedOnAtom);
    return [...get(serverConfigsAtom)].flatMap(([environmentId, { environment }]) =>
      environment.capabilities.agentActivityPublishing === false &&
      turnedOn.get(environmentId) !== environment
        ? [{ environmentId, label: environment.label }]
        : [],
    );
  }).pipe(Atom.withLabel("agent-activity-publishing:silent-hosts"));

  const turnOnCommand = createEnvironmentCommand(runtime, {
    label: "agent-activity-publishing:turn-on",
    execute: (_input: null, registry, environmentId) =>
      executeConnectedEnvironmentHttpRequest({
        group: "connect",
        method: "POST",
        url: (urls) => urls.preferences(),
        timeoutMs: PREFERENCES_TIMEOUT_MS,
        request: ({ client, headers }) =>
          client.preferences({ headers, payload: { publishAgentActivity: true } }),
      }).pipe(
        Effect.tap((state) =>
          Effect.sync(() => {
            const environment = registry.get(serverConfigsAtom).get(environmentId)?.environment;
            // The switch alone sends nothing until the host is linked to the relay.
            if (!state.linked || state.linkRevoked === true || environment === undefined) return;
            registry.update(turnedOnAtom, (current) =>
              new Map(current).set(environmentId, environment),
            );
          }),
        ),
      ),
  });

  return {
    silentHostsAtom,
    /** Skips hosts this session may not change; false when any of them is still silent. */
    turnOn: async (
      registry: AtomRegistry.AtomRegistry,
      environmentIds: ReadonlyArray<EnvironmentId>,
      mayTurnOn: (environmentId: EnvironmentId) => boolean,
    ) => {
      await Promise.all(
        environmentIds
          .filter(mayTurnOn)
          .map((environmentId) =>
            runAtomCommand(registry, turnOnCommand, { environmentId, input: null }),
          ),
      );
      return !registry
        .get(silentHostsAtom)
        .some(({ environmentId }) => environmentIds.includes(environmentId));
    },
  };
}
