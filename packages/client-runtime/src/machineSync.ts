import {
  SavedKeyName,
  type EnvironmentId,
  type MachineSyncError,
  type MachineSyncStatus,
  type MachineSyncUnavailableReason,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import { errorDisplayMessage } from "./errors/translatable.ts";

const decodeSavedKeyName = Schema.decodeUnknownOption(SavedKeyName);

/** Undefined for a name the server would refuse. */
export const parseSavedKeyName = (text: string) => Option.getOrUndefined(decodeSavedKeyName(text));

export const SAVED_KEY_NAME_HINT = msg(
  "Use letters, digits, spaces, dots, dashes and underscores, starting with a letter or digit.",
);

export interface SyncedMachineRow {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly synced: boolean;
  readonly detail: string | null;
  readonly canChange: boolean;
}

const UNAVAILABLE: Record<MachineSyncUnavailableReason, string> = {
  not_connected: msg("Set up Sled Connect on this machine to sync with your others."),
  relay_outdated: msg("Your Sled Connect relay is too old to sync. Update it, then come back."),
  relay_unreachable: msg(
    "Couldn’t reach your Sled Connect relay. Your saved keys still work here.",
  ),
};

/** Only a machine that already syncs can let another in, since only it can read the key. */
export function syncedMachines(status: MachineSyncStatus, resolve: M = mSource) {
  const anySynced = status.machines.some((machine) => machine.synced);
  const thisSynced = status.machines.some((machine) => machine.thisMachine && machine.synced);
  const rows = [...status.machines]
    .sort((left, right) => Number(right.thisMachine) - Number(left.thisMachine))
    .map((machine): SyncedMachineRow => {
      const mayAdd = thisSynced || (!anySynced && machine.thisMachine);
      return {
        environmentId: machine.environmentId,
        label: machine.label,
        synced: machine.synced,
        canChange: machine.synced ? thisSynced : mayAdd && machine.ready,
        detail: machine.thisMachine
          ? resolve(msg("This machine"))
          : machine.ready || machine.synced
            ? null
            : resolve(msg("Update Sled Code there first.")),
      };
    });
  return {
    rows,
    notice:
      status.unavailable !== null
        ? resolve(UNAVAILABLE[status.unavailable])
        : anySynced && !thisSynced
          ? resolve(
              msg(
                "Your other machines already sync. Open this page on one of them to add this one.",
              ),
            )
          : null,
    summary: thisSynced
      ? resolve(
          msg`Keys: ${{ keys: status.savedKeys.length }} · MCP servers: ${{ mcpServers: status.mcpServers.length }} · Skills: ${{ skills: status.skills.length }}`,
        )
      : null,
    skipped:
      thisSynced && status.skippedSkills.length > 0
        ? resolve(
            msg`Too large to sync: ${{ skills: status.skippedSkills.join(", ") }}. Skills over 20 MB stay on their own machine.`,
          )
        : null,
  };
}

const FAILURES: Record<MachineSyncError["reason"], string> = {
  ask_a_synced_machine: msg(
    "Another machine already syncs. Turn this one on from a machine that syncs.",
  ),
  machine_not_ready: msg("That machine needs a newer version of Sled Code before it can sync."),
  not_connected: UNAVAILABLE.not_connected,
  relay_outdated: UNAVAILABLE.relay_outdated,
  relay_unreachable: msg("Couldn’t reach your Sled Connect relay. Try again."),
  store_failed: msg("Couldn’t save this on the machine. Try again."),
};

/** Never repeats an unknown failure's text, which can hold the typed key. */
export function machineSyncFailureMessage(failure: unknown, resolve: M = mSource): string {
  if (typeof failure === "object" && failure !== null && "_tag" in failure) {
    if (failure._tag === "MachineSyncError") {
      return resolve(FAILURES[(failure as MachineSyncError).reason]);
    }
    if (failure._tag === "EnvironmentAuthorizationError") {
      const message = errorDisplayMessage(failure, resolve);
      if (message !== null) return message;
    }
  }
  return resolve(msg("Couldn’t save this. Try again."));
}
