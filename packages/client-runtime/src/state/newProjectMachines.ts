// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- Atom reads are synchronous and age snapshots by the wall clock.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import { formatBytes } from "@t3tools/shared/formatBytes";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { type M, msg, mSource } from "gt-i18n";

import {
  connectionStatusText,
  connectionStatusTitle,
  type EnvironmentConnectionPresentation,
  type EnvironmentPresentation,
} from "../connection/presentation.ts";
import { offersLinkedEnvironments } from "../linkRequest.ts";
import { chooseLoadBalancedEnvironment } from "../load-balancing.ts";
import { projectHasReadyProvider } from "./newThreadProject.ts";

// Mirrors the freshness window in chooseLoadBalancedEnvironment.
const HOST_RESOURCES_FRESH_MS = 15_000;

export interface HostLoad {
  readonly environmentId: EnvironmentId;
  readonly resources: HostResourcesSnapshot | null;
  readonly receivedAt: number;
  readonly alwaysOn: boolean | undefined;
  readonly pending: boolean;
  readonly failed: boolean;
}

/** How busy each machine is, keyed by its ids joined with a newline. Polls nothing on its own. */
export function createHostLoadsAtom(serverEnvironment: {
  readonly hostResources: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: Record<string, never>;
  }) => Atom.Atom<AsyncResult.AsyncResult<HostResourcesSnapshot, unknown>>;
  readonly configValueAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerConfig | null>;
}) {
  return Atom.family((environmentIdsKey: string) =>
    Atom.make((get) => {
      const evaluatedAt = Date.now();
      const loads = (
        environmentIdsKey === "" ? [] : (environmentIdsKey.split("\n") as EnvironmentId[])
      ).map((environmentId): HostLoad => {
        const result = get(serverEnvironment.hostResources({ environmentId, input: {} }));
        return {
          environmentId,
          resources: result._tag === "Success" ? result.value : null,
          receivedAt: result._tag === "Success" ? result.timestamp : 0,
          alwaysOn: get(serverEnvironment.configValueAtom(environmentId))?.environment.alwaysOn,
          pending: result._tag === "Initial" || result.waiting,
          failed: result._tag === "Failure",
        };
      });
      // Re-read when the next fresh snapshot ages out, so a frozen evaluatedAt never selects it.
      const nextExpiry = Math.min(
        ...loads
          .map((load) => load.receivedAt + HOST_RESOURCES_FRESH_MS)
          .filter((expiresAt) => expiresAt >= evaluatedAt),
      );
      if (Number.isFinite(nextExpiry)) {
        const timer = setTimeout(() => get.refreshSelf(), nextExpiry - evaluatedAt + 1);
        get.addFinalizer(() => clearTimeout(timer));
      }
      return { evaluatedAt, resources: loads };
    }).pipe(Atom.withLabel("host-loads")),
  );
}

export interface UnsavedLinkedMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** The connected environment that links to it and can pair this client with it. */
  readonly viaEnvironmentId: EnvironmentId;
}

/** Machines a connected environment links to that this client has not saved itself. */
export function createUnsavedLinkedMachinesAtom(input: {
  readonly presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  readonly names: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: Record<string, never>;
  }) => Atom.Atom<
    AsyncResult.AsyncResult<
      { readonly links: ReadonlyArray<Pick<UnsavedLinkedMachine, "environmentId" | "label">> },
      unknown
    >
  >;
}) {
  return Atom.make((get) => {
    const presentations = get(input.presentationsAtom);
    const seen = new Set(presentations.keys());
    const machines: UnsavedLinkedMachine[] = [];
    for (const [viaEnvironmentId, { connection, serverConfig }] of presentations) {
      if (connection.phase !== "connected" || !offersLinkedEnvironments(serverConfig)) continue;
      const links = get(input.names({ environmentId: viaEnvironmentId, input: {} }));
      if (links._tag !== "Success") continue;
      for (const link of links.value.links) {
        if (seen.has(link.environmentId)) continue;
        seen.add(link.environmentId);
        machines.push({ environmentId: link.environmentId, label: link.label, viaEnvironmentId });
      }
    }
    return machines;
  }).pipe(Atom.withLabel("unsaved-linked-machines"));
}

export const NO_LINKED_MACHINES_ATOM = Atom.make<ReadonlyArray<UnsavedLinkedMachine>>([]).pipe(
  Atom.withLabel("unsaved-linked-machines:none"),
);

export interface NewProjectMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Why it cannot take a new project now; null when it can. */
  readonly unavailable: string | null;
  /** Null while unknown. A machine without a provider holds a project but runs no thread in it. */
  readonly hasReadyProvider: boolean | null;
}

export interface LinkedMachineConnection {
  readonly environmentId: EnvironmentId;
  readonly phase: "connecting" | "unreachable";
}

export interface NewProjectMachineChoice {
  readonly environmentId: EnvironmentId;
  /** `checking` until a machine is chosen, or for good when their load cannot be compared. */
  readonly balance: "manual" | "checking" | "picked";
}

/** Why a saved machine cannot take a new project now; null when it can. */
export function newProjectMachineUnavailable(
  connection: EnvironmentConnectionPresentation,
  config: Pick<ServerConfig, "newProjectsRoot"> | null | undefined,
  m: M = mSource,
): string | null {
  if (connection.phase === "available") return m(msg("Not connected"));
  // Retries go on by themselves, so their reason would only be noise here.
  if (connection.phase === "reconnecting") return connectionStatusTitle(connection, m);
  if (connection.phase !== "connected") return connectionStatusText(connection, m);
  if (config == null) return m(msg("Connecting…"));
  return config.newProjectsRoot == null
    ? m(msg("Update Sled Code there to create projects on it"))
    : null;
}

export function newProjectMachineIds(
  machines: ReadonlyArray<NewProjectMachine>,
): ReadonlyArray<EnvironmentId> {
  return machines
    .filter((machine) => machine.unavailable === null)
    .map((machine) => machine.environmentId);
}

/** The weight of each machine for Auto balance: 0 keeps new projects off it. */
export function newProjectMachineWeights(
  machines: ReadonlyArray<NewProjectMachine>,
  weights: Readonly<Record<string, number>> = {},
): Readonly<Record<string, number>> {
  return Object.fromEntries(
    machines.map((machine) => [
      machine.environmentId,
      machine.hasReadyProvider === false ? 0 : (weights[machine.environmentId] ?? 50),
    ]),
  );
}

/** What Auto balance can do with the machines at hand. */
export function balanceNewProject(
  machines: ReadonlyArray<NewProjectMachine>,
  loads: { readonly evaluatedAt: number; readonly resources: ReadonlyArray<HostLoad> },
  weights?: Readonly<Record<string, number>>,
): {
  readonly available: boolean;
  readonly candidateIds: ReadonlyArray<EnvironmentId>;
  readonly pending: boolean;
  /** Undefined while the machines are being asked, or when none of them answered. */
  readonly environmentId: EnvironmentId | undefined;
} {
  const machineIds = newProjectMachineIds(machines);
  const balanceWeights = newProjectMachineWeights(machines, weights);
  const candidateIds = machineIds.filter((id) => (balanceWeights[id] ?? 0) > 0);
  const candidates = loads.resources.filter((load) => candidateIds.includes(load.environmentId));
  const pending = candidates.some((load) => load.pending);
  // Balancing refuses overloaded machines, but a new project still has to go somewhere.
  const leastLoaded = () => {
    let least: { readonly environmentId: EnvironmentId; readonly cpu: number } | undefined;
    for (const { environmentId, resources } of candidates) {
      const cpu = resources?.cpuUtilization ?? null;
      if (cpu !== null && (least === undefined || cpu < least.cpu)) least = { environmentId, cpu };
    }
    return least?.environmentId;
  };
  const pick = () =>
    (chooseLoadBalancedEnvironment(
      candidates.map((load) => ({ ...load, weight: balanceWeights[load.environmentId] ?? 0 })),
      loads.evaluatedAt,
    ) as EnvironmentId | null) ?? leastLoaded();
  return {
    available: machineIds.length > 1 && candidateIds.length > 0,
    candidateIds,
    pending: candidateIds.length > 1 && pending,
    environmentId: candidateIds.length === 1 ? candidateIds[0] : pending ? undefined : pick(),
  };
}

/** Follows the machines: settles a pick, replaces one that went away, and takes a new connection. */
export function settleNewProjectMachine(
  choice: NewProjectMachineChoice,
  machines: ReadonlyArray<NewProjectMachine>,
  balance: ReturnType<typeof balanceNewProject>,
  linked: LinkedMachineConnection | null,
): NewProjectMachineChoice {
  const machineIds = newProjectMachineIds(machines);
  if (linked?.phase === "connecting" && machineIds.includes(linked.environmentId)) {
    return { environmentId: linked.environmentId, balance: "manual" };
  }
  if (choice.balance === "checking" && balance.environmentId !== undefined) {
    return { environmentId: balance.environmentId, balance: "picked" };
  }
  if (
    choice.balance === "picked" &&
    (!machineIds.includes(choice.environmentId) ||
      (balance.available && !balance.candidateIds.includes(choice.environmentId)))
  ) {
    return { ...choice, balance: "checking" };
  }
  return choice;
}

export interface NewProjectMachineRow {
  readonly key: string;
  readonly kind: "balance" | "machine" | "linked" | "unavailable" | "connect";
  readonly environmentId: EnvironmentId | null;
  readonly title: string;
  readonly detail: string | null;
  readonly selected: boolean;
  readonly disabled: boolean;
}

/** The "Create on" list, always shown: where a project goes is never left to guess. */
export function newProjectMachineRows(
  input: {
    readonly machines: ReadonlyArray<NewProjectMachine>;
    readonly linkedMachines: ReadonlyArray<UnsavedLinkedMachine>;
    readonly linked: LinkedMachineConnection | null;
    /** Null when no machine can take a project yet. */
    readonly choice: NewProjectMachineChoice | null;
    readonly balance: ReturnType<typeof balanceNewProject>;
    readonly loads: ReadonlyArray<HostLoad>;
  },
  m: M = mSource,
): ReadonlyArray<NewProjectMachineRow> {
  const { balance, choice, linked, linkedMachines, loads, machines } = input;
  const knowsOthers = machines.length + linkedMachines.length > 1;
  const chosenLabel =
    machines.find((machine) => machine.environmentId === choice?.environmentId)?.label ?? "";
  const describeBalance = () => {
    if (!balance.available) return m(msg("Needs two connected machines"));
    if (choice === null || choice.balance === "manual")
      return m(msg("Picks the least busy machine"));
    if (choice.balance === "checking") {
      return balance.pending
        ? m(msg("Checking machines…"))
        : m(msg`Couldn't compare machines. Using ${{ machine: chosenLabel }}`);
    }
    return balance.candidateIds.length === 1
      ? m(msg`Only ${{ machine: chosenLabel }} can take it`)
      : m(msg`Least busy: ${{ machine: chosenLabel }}`);
  };
  const describeLoad = (machine: NewProjectMachine) => {
    if (machine.hasReadyProvider === false) return m(msg("No AI provider set up"));
    const load = loads.find((item) => item.environmentId === machine.environmentId)?.resources;
    if (!load || load.cpuUtilization === null) return null;
    return m(
      msg`${{ cpu: Math.round(load.cpuUtilization * 100) }}% CPU · ${{ memory: formatBytes(load.availableMemoryBytes) }} memory free`,
    );
  };
  return [
    // Offered before a second machine is ready, so the rows do not move once it is.
    ...(knowsOthers
      ? [
          {
            key: "balance",
            kind: "balance" as const,
            environmentId: null,
            title: m(msg("Auto balance")),
            detail: describeBalance(),
            selected: choice !== null && choice.balance !== "manual",
            disabled: !balance.available,
          },
        ]
      : []),
    ...machines
      .filter((machine) => machine.unavailable === null)
      .map((machine) => ({
        key: machine.environmentId,
        kind: "machine" as const,
        environmentId: machine.environmentId,
        title: machine.label,
        detail: describeLoad(machine),
        selected: choice?.balance === "manual" && machine.environmentId === choice.environmentId,
        disabled: false,
      })),
    ...linkedMachines.map((machine) => {
      const phase = linked?.environmentId === machine.environmentId ? linked.phase : null;
      return {
        key: machine.environmentId,
        kind: "linked" as const,
        environmentId: machine.environmentId,
        title: machine.label,
        detail:
          phase === "connecting"
            ? m(msg("Connecting…"))
            : phase === "unreachable"
              ? m(msg("Couldn't reach it from this device. Select to try again"))
              : m(msg("Linked machine. Select to connect and use it")),
        selected: false,
        disabled: phase === "connecting",
      };
    }),
    ...machines
      .filter((machine) => machine.unavailable !== null)
      .map((machine) => ({
        key: machine.environmentId,
        kind: "unavailable" as const,
        environmentId: machine.environmentId,
        title: machine.label,
        detail: machine.unavailable,
        selected: false,
        disabled: true,
      })),
    ...(knowsOthers
      ? []
      : [
          {
            key: "connect",
            kind: "connect" as const,
            environmentId: null,
            title: m(msg("Connect another machine")),
            detail: null,
            selected: false,
            disabled: false,
          },
        ]),
  ];
}

/** A client's saved machines, pinned first, as places for a new project. */
export function newProjectMachinesFrom(
  presentations: ReadonlyMap<EnvironmentId, EnvironmentPresentation>,
  providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>,
  m: M = mSource,
): ReadonlyArray<NewProjectMachine> {
  return [...presentations]
    .filter(([, { entry }]) => entry.enabled !== false)
    .sort(
      ([, left], [, right]) =>
        Number(right.entry.pinned === true) - Number(left.entry.pinned === true) ||
        left.entry.target.label.localeCompare(right.entry.target.label),
    )
    .map(([environmentId, { connection, entry, serverConfig }]) => {
      const providers = providersByEnvironment.get(environmentId);
      return {
        environmentId,
        label: entry.target.label,
        unavailable: newProjectMachineUnavailable(connection, serverConfig, m),
        hasReadyProvider: projectHasReadyProvider(
          connection.phase === "connected",
          serverConfig && providers ? { ...serverConfig, providers } : undefined,
          null,
        ),
      };
    });
}

/** Where a new project goes, from what was picked and what the machines report. */
export function resolveNewProjectMachine(
  input: {
    readonly machines: ReadonlyArray<NewProjectMachine>;
    readonly linkedMachines: ReadonlyArray<UnsavedLinkedMachine>;
    readonly loads: { readonly evaluatedAt: number; readonly resources: ReadonlyArray<HostLoad> };
    /** Null until something is picked. */
    readonly choice: NewProjectMachineChoice | null;
    readonly linked: LinkedMachineConnection | null;
  },
  m: M = mSource,
) {
  const { linked, linkedMachines, loads, machines } = input;
  const ready = machines.filter((machine) => machine.unavailable === null);
  const first = ready.find((machine) => machine.hasReadyProvider !== false) ?? ready[0];
  const balance = balanceNewProject(machines, loads);
  const connected =
    linked?.phase === "connecting" &&
    ready.some((machine) => machine.environmentId === linked.environmentId);
  const current: NewProjectMachineChoice | null =
    input.choice ?? (first ? { environmentId: first.environmentId, balance: "manual" } : null);
  const choice =
    current === null ? null : settleNewProjectMachine(current, machines, balance, linked);
  return {
    /** Store it when it is not the choice passed in: a pick has to hold while a name is typed. */
    choice,
    settled: choice !== current || connected,
    /** Null until a machine that can take the project is chosen. */
    environmentId:
      choice !== null && ready.some((machine) => machine.environmentId === choice.environmentId)
        ? choice.environmentId
        : null,
    /** A machine is still being compared or connected, so creating now could land elsewhere. */
    pending:
      (linked?.phase === "connecting" && !connected) ||
      (choice?.balance === "checking" && balance.pending),
    rows: newProjectMachineRows(
      { machines, linkedMachines, linked, choice, balance, loads: loads.resources },
      m,
    ),
  };
}
