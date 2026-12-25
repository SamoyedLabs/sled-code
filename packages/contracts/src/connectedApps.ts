import * as Schema from "effect/Schema";

import { PortSchema } from "./baseSchemas.ts";

// ── Between a server and its owner's Sled Connect relay ─────────────

/** The loopback port to publish, or null to take connected apps off the tunnel. */
export const RelayConnectedAppsRequest = Schema.Struct({ port: Schema.NullOr(PortSchema) });
export type RelayConnectedAppsRequest = typeof RelayConnectedAppsRequest.Type;

export const RelayConnectedAppsResponse = Schema.Struct({ url: Schema.NullOr(Schema.String) });
export type RelayConnectedAppsResponse = typeof RelayConnectedAppsResponse.Type;

// ── Between a server and its clients ────────────────────────────────

export const ConnectedAppsState = Schema.Literals([
  "off",
  "installing",
  "starting",
  "running",
  "failed",
  /** Another of the user's machines runs them; agents here use that one. */
  "elsewhere",
  /** No build for this machine. */
  "unsupported",
]);
export type ConnectedAppsState = typeof ConnectedAppsState.Type;

export const ConnectedAppsStatus = Schema.Struct({
  state: ConnectedAppsState,
  /** Why only this machine can use them, while they run. Null once the others can too. */
  localOnly: Schema.NullOr(
    Schema.Literals(["not_connected", "relay_outdated", "relay_unreachable"]),
  ),
});
export type ConnectedAppsStatus = typeof ConnectedAppsStatus.Type;

export const ConnectedAppsSetEnabledInput = Schema.Struct({ enabled: Schema.Boolean });
export type ConnectedAppsSetEnabledInput = typeof ConnectedAppsSetEnabledInput.Type;

/** Signs one browser in to the page where accounts are connected. Works once, for minutes. */
export const ConnectedAppsOpenResult = Schema.Struct({ url: Schema.String });
export type ConnectedAppsOpenResult = typeof ConnectedAppsOpenResult.Type;

const CONNECTED_APPS_ERROR_MESSAGES = {
  not_running: "Connected apps are not running on this machine yet.",
  open_failed: "Could not make a sign-in link. Try again.",
  runs_elsewhere: "Another of your machines already runs connected apps.",
  store_failed: "Could not save this on the machine.",
  unsupported: "Connected apps do not run on this kind of machine.",
} as const;

export class ConnectedAppsError extends Schema.TaggedError<ConnectedAppsError>()(
  "ConnectedAppsError",
  {
    reason: Schema.Literals(
      Object.keys(CONNECTED_APPS_ERROR_MESSAGES) as Array<
        keyof typeof CONNECTED_APPS_ERROR_MESSAGES
      >,
    ),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message() {
    return CONNECTED_APPS_ERROR_MESSAGES[this.reason];
  }
}
