import { changeScopeForRead, changeToken, type ChangeScope } from "./changeScope.ts";
import { openbotAdminCommandKey } from "./browserNavigation.ts";
import { createOpenbotPrivilegedAtoms } from "./privileged.ts";
import { createOpenbotSettingsAtoms } from "./SettingsAtoms.ts";
import { createOpenbotContinuityAtoms } from "./continuity.ts";
import { createOpenbotTemplateAtoms } from "./TemplateAtoms.ts";
import { createOpenbotCatalogAtoms } from "./CatalogAtoms.ts";
import { createOpenbotDataAtoms } from "./DataAtoms.ts";
import type { OpenbotHostReadInput } from "@t3tools/contracts/openbot";
import type { OpenbotReadRequest } from "@t3tools/contracts/openbotApi";
import type { OpenbotCodingListInput } from "@t3tools/contracts/openbotCoding";
import type { OpenbotCodingPolicyScope } from "@t3tools/contracts/openbotCodingPolicy";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import type * as HttpClient from "effect/http/HttpClient";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "../state/runtime.ts";
import {
  readHostStatus,
  readRuntimeStatus,
  readMaintenanceStatus,
  listAgents,
  read,
  codingTasks,
  sledToolsStatus,
  attentionSnapshot,
  readFromHost,
  readCodingPolicy,
} from "./rpc/index.ts";
import { createOpenbotFileAtoms } from "./files.ts";
import { createOpenbotComputerAtoms } from "./ComputerAtoms.ts";
import { createOpenbotBrowserAtoms } from "./browserAtoms.ts";
import { mSource, msg } from "gt-i18n";

export function createOpenbotAtoms<R, E>(
  runtime: Atom.AtomRuntime<HttpClient.HttpClient | EnvironmentRegistry.EnvironmentRegistry | R, E>,
) {
  const changes = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "openbot:changes",
    tag: WS_METHODS.openbotSubscribeChanges,
    idleTtlMs: 0,
  });
  const scopedTriggers = Atom.family((key: string) => {
    const target = JSON.parse(key) as { environmentId: EnvironmentId; scope: ChangeScope };
    return Atom.map(changes({ environmentId: target.environmentId, input: {} }), (result) =>
      result._tag === "Success" ? changeToken(result.value, target.scope) : result._tag,
    );
  });
  const triggerFor = (environmentId: EnvironmentId, scope: ChangeScope) =>
    scopedTriggers(JSON.stringify({ environmentId, scope }));
  const scopedRefresh =
    (resources: ChangeScope["resources"]) =>
    ({ environmentId }: { readonly environmentId: EnvironmentId }) =>
      triggerFor(environmentId, { resources });
  const refreshTrigger = scopedRefresh(["configuration"]);
  const readRefresh = ({
    environmentId,
    input,
  }: {
    readonly environmentId: EnvironmentId;
    readonly input: OpenbotReadRequest;
  }) => triggerFor(environmentId, changeScopeForRead(input));
  const hostReadRefresh = ({
    environmentId,
    input,
  }: {
    readonly environmentId: EnvironmentId;
    readonly input: OpenbotHostReadInput;
  }) => triggerFor(environmentId, changeScopeForRead(input.request));
  const agents = createEnvironmentQueryAtomFamily(runtime, {
    label: "openbot:agents",
    execute: (_input: Record<string, never>) => listAgents(),
    staleTimeMs: 5_000,
    refreshTrigger: scopedRefresh(["agents", "activity"]),
  });
  const attention = createEnvironmentQueryAtomFamily(runtime, {
    label: "openbot:attention",
    execute: (_input: Record<string, never>) => attentionSnapshot(),
    refreshTrigger: scopedRefresh(["attention"]),
    staleTimeMs: 5_000,
  });
  const upstream = createEnvironmentQueryAtomFamily(runtime, {
    label: "openbot:runtime",
    execute: (_input: Record<string, never>) => readRuntimeStatus(),
    staleTimeMs: 5_000,
    refreshTrigger,
  });
  const codingPolicy = createEnvironmentQueryAtomFamily(runtime, {
    label: "openbot:coding-policy",
    execute: (input: OpenbotCodingPolicyScope) => readCodingPolicy(input),
    staleTimeMs: 5_000,
    refreshTrigger,
  });
  const maintenance = createEnvironmentQueryAtomFamily(runtime, {
    label: "openbot:maintenance",
    execute: (_input: Record<string, never>) => readMaintenanceStatus(),
    staleTimeMs: 5_000,
    refreshTrigger,
  });
  return {
    ...createOpenbotContinuityAtoms(runtime, refreshTrigger),
    maintenance,
    maintenanceCommand: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Update upstream maintenance")),
      tag: WS_METHODS.openbotMaintenanceCommand,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => registry.refresh(maintenance({ environmentId, input: {} }))),
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    ...createOpenbotFileAtoms(
      runtime,
      scopedRefresh(["configuration", "queue", "tasks", "conversation"]),
    ),
    ...createOpenbotPrivilegedAtoms(
      runtime,
      scopedRefresh(["configuration", "attention", "activity"]),
    ),
    ...createOpenbotBrowserAtoms(runtime),
    liveVoiceCommand: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Bot live voice")),
      tag: WS_METHODS.openbotLiveVoiceCommand,
    }),
    ...createOpenbotComputerAtoms(runtime),
    ...createOpenbotDataAtoms(runtime),
    ...createOpenbotCatalogAtoms(runtime),
    ...createOpenbotTemplateAtoms(runtime),
    ...createOpenbotSettingsAtoms(runtime),
    codingPolicy,
    codingPolicyEnable: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Enable bot coding delegation")),
      tag: WS_METHODS.openbotCodingPolicyEnable,
      onSuccess: ({ environmentId, input }, registry) =>
        Effect.sync(() =>
          registry.refresh(
            codingPolicy({
              environmentId,
              input: { hostId: input.hostId, agentId: input.agentId },
            }),
          ),
        ),
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => `${environmentId}:${input.hostId}:${input.agentId}`,
      },
    }),
    codingPolicyDisable: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Disable bot coding delegation")),
      tag: WS_METHODS.openbotCodingPolicyDisable,
      onSuccess: ({ environmentId, input }, registry) =>
        Effect.sync(() =>
          registry.refresh(
            codingPolicy({
              environmentId,
              input: { hostId: input.hostId, agentId: input.agentId },
            }),
          ),
        ),
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => `${environmentId}:${input.hostId}:${input.agentId}`,
      },
    }),
    changes,
    upstream,
    checkRuntime: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Check bot engine release")),
      tag: WS_METHODS.openbotUpstreamCheck,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => registry.refresh(upstream({ environmentId, input: {} }))),
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    stageRuntime: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Download bot engine release")),
      tag: WS_METHODS.openbotUpstreamStage,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => registry.refresh(upstream({ environmentId, input: {} }))),
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    installRuntime: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Install bot engine release")),
      tag: WS_METHODS.openbotUpstreamInstall,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => registry.refresh(upstream({ environmentId, input: {} }))),
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    activateRuntime: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Activate bot engine release")),
      tag: WS_METHODS.openbotRuntimeActivate,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => registry.refresh(upstream({ environmentId, input: {} }))),
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    rollbackRuntime: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Roll back bot engine release")),
      tag: WS_METHODS.openbotRuntimeRollback,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => registry.refresh(upstream({ environmentId, input: {} }))),
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    attention,
    attentionRespond: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Respond to bot request")),
      tag: WS_METHODS.openbotAttentionRespond,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => registry.refresh(attention({ environmentId, input: {} }))),
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    status: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot:status",
      execute: (_input: Record<string, never>) => readHostStatus(),
      staleTimeMs: 5_000,
      refreshTrigger,
    }),
    agents,
    read: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot:read",
      execute: (input: OpenbotReadRequest) => read(input),
      staleTimeMs: 5_000,
      refreshTrigger: readRefresh,
    }),
    readFromHost: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot:host-read",
      execute: (input: OpenbotHostReadInput) => readFromHost(input),
      staleTimeMs: 5_000,
      refreshTrigger: hostReadRefresh,
    }),
    sledTools: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot:sled-tools",
      execute: (_input: Record<string, never>) => sledToolsStatus(),
      staleTimeMs: 5_000,
      refreshTrigger,
    }),
    connectSledTools: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Connect bots to Sled")),
      tag: WS_METHODS.openbotSledToolsConnect,
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    disconnectSledTools: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Disconnect bots from Sled")),
      tag: WS_METHODS.openbotSledToolsDisconnect,
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    codingTasks: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot:coding-tasks",
      execute: (input: OpenbotCodingListInput) => codingTasks(input),
      staleTimeMs: 5_000,
      refreshTrigger: scopedRefresh(["tasks", "activity"]),
    }),
    write: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Update bot task")),
      tag: WS_METHODS.openbotWrite,
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    writeToHost: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Update bot conversation or task")),
      tag: WS_METHODS.openbotWriteToHost,
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    admin: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Update bot")),
      tag: WS_METHODS.openbotAdmin,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => {
          registry.refresh(agents({ environmentId, input: {} }));
          registry.refresh(attention({ environmentId, input: {} }));
        }),
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => openbotAdminCommandKey(environmentId, input.operation),
      },
    }),
    adminToHost: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Update bot engine configuration")),
      tag: WS_METHODS.openbotAdminToHost,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => {
          registry.refresh(agents({ environmentId, input: {} }));
          registry.refresh(attention({ environmentId, input: {} }));
        }),
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) =>
          openbotAdminCommandKey(environmentId, input.request.operation),
      },
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Start bot engine")),
      tag: WS_METHODS.openbotStart,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
    stop: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Stop bot engine")),
      tag: WS_METHODS.openbotStop,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
  };
}
