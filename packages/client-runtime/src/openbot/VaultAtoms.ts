import {
  OpenbotVaultState,
  WS_METHODS,
  type EnvironmentId,
  type OpenbotVaultRequest,
} from "@t3tools/contracts";
import { mSource, msg } from "gt-i18n";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { HttpClient } from "effect/http";
import { Atom } from "effect/reactivity";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import type { BotPasswordManager } from "../savedLogins.ts";
import { requestGuarded } from "../rpc/client.ts";
import { createEnvironmentQueryAtomFamily, createEnvironmentRpcCommand } from "../state/runtime.ts";
import { readHostStatus } from "./rpc/index.ts";

const decodeVault = Schema.decodeUnknownEffect(OpenbotVaultState);
const decodeManager = Schema.decodeUnknownEffect(
  Schema.Struct({
    state: Schema.String,
    error: Schema.NullOr(Schema.String),
    /** Bitwarden only. */
    serverUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
    /** 1Password only. */
    vaultNames: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
);

/** The vault of a machine's bots: names and accounts to list, and secrets only on request. */
export function createOpenbotVaultAtoms<R, E>(
  runtime: Atom.AtomRuntime<HttpClient.HttpClient | EnvironmentRegistry.EnvironmentRegistry | R, E>,
) {
  const ask = (hostId: string, request: OpenbotVaultRequest) =>
    requestGuarded(WS_METHODS.openbotAdminToHost, { hostId, request });
  const revision = Atom.family((_environmentId: EnvironmentId) => Atom.make(0));
  const bump = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
    Effect.sync(() => registry.update(revision(environmentId), (count) => count + 1));
  const refreshTrigger = ({ environmentId }: { readonly environmentId: EnvironmentId }) =>
    revision(environmentId);
  return {
    /** Whether bots run on a machine. Only then does it have a vault. */
    host: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot-vault:host",
      execute: (_input: Record<string, never>) => readHostStatus(),
      refreshIntervalMs: 5_000,
      refreshTrigger,
    }),
    startBots: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Start bot engine")),
      tag: WS_METHODS.openbotStart,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
      onSuccess: ({ environmentId }, registry) => bump(registry, environmentId),
    }),
    items: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot-vault:items",
      execute: ({ hostId }: { readonly hostId: string }) =>
        ask(hostId, { operation: "vault.list", version: "v2" }).pipe(Effect.flatMap(decodeVault)),
      refreshIntervalMs: 30_000,
      refreshTrigger,
    }),
    manager: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot-vault:manager",
      execute: ({
        hostId,
        manager,
      }: {
        readonly hostId: string;
        readonly manager: BotPasswordManager;
      }) =>
        ask(hostId, { operation: `vault.${manager}.status` }).pipe(Effect.flatMap(decodeManager)),
      refreshIntervalMs: 30_000,
      refreshTrigger,
    }),
    /** Reads one secret, for showing or copying it. */
    reveal: createEnvironmentRpcCommand(runtime, {
      label: "openbot-vault:reveal",
      tag: WS_METHODS.openbotAdminToHost,
    }),
    change: createEnvironmentRpcCommand(runtime, {
      label: "openbot-vault:change",
      tag: WS_METHODS.openbotAdminToHost,
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
      onSuccess: ({ environmentId }, registry) => bump(registry, environmentId),
    }),
  };
}
