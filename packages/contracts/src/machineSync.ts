import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { EnvironmentId, TrimmedNonEmptyString } from "./baseSchemas.ts";

// ── Between a server and its owner's Sled Connect relay ─────────────

/** The relay stores and orders these; only machines holding the sync key can read `data`. */
const MachineSyncItem = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  /** Encrypted, or null once deleted. */
  data: Schema.NullOr(Schema.String),
});

export const MachineSyncPullRequest = Schema.Struct({
  /** What other machines seal the sync key to. */
  publicKey: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  since: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type MachineSyncPullRequest = typeof MachineSyncPullRequest.Type;

export const MachineSyncPullResponse = Schema.Struct({
  machines: Schema.Array(
    Schema.Struct({
      environmentId: EnvironmentId,
      label: Schema.String,
      /** Null until that machine runs a version that syncs. */
      publicKey: Schema.NullOr(Schema.String),
      synced: Schema.Boolean,
    }),
  ),
  /** The sync key, sealed to this machine. Null while it does not sync. */
  sealedKey: Schema.NullOr(Schema.String),
  items: Schema.Array(MachineSyncItem),
  /** The next `since`. */
  revision: Schema.Int,
  more: Schema.Boolean,
});
export type MachineSyncPullResponse = typeof MachineSyncPullResponse.Type;

export const MachineSyncPushRequest = Schema.Struct({ item: MachineSyncItem });
export type MachineSyncPushRequest = typeof MachineSyncPushRequest.Type;

export const MachineSyncMemberRequest = Schema.Struct({
  environmentId: EnvironmentId,
  /** Null stops that machine syncing. */
  sealedKey: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(1000))),
  /** The key it was sealed to, so a machine that changed keys meanwhile is not added. */
  publicKey: Schema.NullOr(TrimmedNonEmptyString),
});
export type MachineSyncMemberRequest = typeof MachineSyncMemberRequest.Type;

// ── Between a server and its clients ────────────────────────────────

/** Agents ask for a saved key by this name. */
export const SavedKeyName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/),
);
export type SavedKeyName = typeof SavedKeyName.Type;

/** Long enough for a private SSH key. */
const SavedKeyValue = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32_768));

export const SavedKeySetInput = Schema.Struct({ name: SavedKeyName, value: SavedKeyValue });
export type SavedKeySetInput = typeof SavedKeySetInput.Type;
export const SavedKeyRemoveInput = Schema.Struct({ name: SavedKeyName });
export type SavedKeyRemoveInput = typeof SavedKeyRemoveInput.Type;

export const MachineSyncUnavailableReason = Schema.Literals([
  "not_connected",
  "relay_outdated",
  "relay_unreachable",
]);
export type MachineSyncUnavailableReason = typeof MachineSyncUnavailableReason.Type;

export const MachineSyncStatus = Schema.Struct({
  savedKeys: Schema.Array(SavedKeyName),
  /** Why machines cannot be listed right now. */
  unavailable: Schema.NullOr(MachineSyncUnavailableReason),
  machines: Schema.Array(
    Schema.Struct({
      environmentId: EnvironmentId,
      label: Schema.String,
      thisMachine: Schema.Boolean,
      synced: Schema.Boolean,
      /** False until it runs a version that syncs. */
      ready: Schema.Boolean,
    }),
  ),
  skills: Schema.Array(Schema.String),
  mcpServers: Schema.Array(Schema.String),
  /** Skills over the size limit. */
  skippedSkills: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type MachineSyncStatus = typeof MachineSyncStatus.Type;

export const MachineSyncSetMachineInput = Schema.Struct({
  environmentId: EnvironmentId,
  synced: Schema.Boolean,
});
export type MachineSyncSetMachineInput = typeof MachineSyncSetMachineInput.Type;

const MACHINE_SYNC_ERROR_MESSAGES = {
  ask_a_synced_machine:
    "Another machine already syncs. Turn this one on from a machine that syncs.",
  machine_not_ready: "That machine has not connected with a version of Sled Code that syncs yet.",
  not_connected: "Set up Sled Connect on this machine first.",
  relay_outdated: "Your Sled Connect relay is too old to sync. Update it, then try again.",
  relay_unreachable: "Could not reach your Sled Connect relay. Try again.",
  store_failed: "Could not save this on the machine.",
} as const;

export class MachineSyncError extends Schema.TaggedError<MachineSyncError>()("MachineSyncError", {
  reason: Schema.Literals(
    Object.keys(MACHINE_SYNC_ERROR_MESSAGES) as Array<keyof typeof MACHINE_SYNC_ERROR_MESSAGES>,
  ),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message() {
    return MACHINE_SYNC_ERROR_MESSAGES[this.reason];
  }
}
