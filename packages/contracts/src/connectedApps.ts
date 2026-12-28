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

const ConnectedAppsId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const ConnectedAppIcon = Schema.Struct({
  url: Schema.String,
  /** Drawn on dark backgrounds instead, when the app has one of its own for them. */
  darkUrl: Schema.optionalKey(Schema.String),
});
export type ConnectedAppIcon = typeof ConnectedAppIcon.Type;

/** An app that can be added. */
export const ConnectedAppOffer = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  icon: Schema.NullOr(ConnectedAppIcon),
  /** Its id once it is added. */
  app: Schema.NullOr(Schema.String),
});
export type ConnectedAppOffer = typeof ConnectedAppOffer.Type;

export const ConnectedAppAccount = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  /** Whether the user has to sign in again, or paste another key, before agents can use it. */
  works: Schema.Boolean,
});
export type ConnectedAppAccount = typeof ConnectedAppAccount.Type;

/** One way to sign in: in a browser, or by pasting a key. */
export const ConnectedAppSignInMethod = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("browser"),
    /** The service only signs in users of an OAuth client, which the user has to register there. */
    needsClient: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("key"),
    method: Schema.String,
    label: Schema.NullOr(Schema.String),
    fields: Schema.Array(
      Schema.Struct({ name: Schema.String, secret: Schema.Boolean, required: Schema.Boolean }),
    ),
  }),
]);
export type ConnectedAppSignInMethod = typeof ConnectedAppSignInMethod.Type;

/** Something an app signs in to. Nearly every app has exactly one. */
export const ConnectedAppService = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  methods: Schema.Array(ConnectedAppSignInMethod),
  accounts: Schema.Array(ConnectedAppAccount),
});
export type ConnectedAppService = typeof ConnectedAppService.Type;

export const ConnectedApp = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  icon: Schema.NullOr(ConnectedAppIcon),
  services: Schema.Array(ConnectedAppService),
});
export type ConnectedApp = typeof ConnectedApp.Type;

export const ConnectedAppsListResult = Schema.Struct({ apps: Schema.Array(ConnectedApp) });
export type ConnectedAppsListResult = typeof ConnectedAppsListResult.Type;

export const ConnectedAppsSearchInput = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(200)),
});
export type ConnectedAppsSearchInput = typeof ConnectedAppsSearchInput.Type;
export const ConnectedAppsSearchResult = Schema.Struct({
  /** The first matches; without a query, the most used apps. */
  apps: Schema.Array(ConnectedAppOffer),
  total: Schema.Int,
});
export type ConnectedAppsSearchResult = typeof ConnectedAppsSearchResult.Type;

export const ConnectedAppsAddInput = Schema.Struct({ id: ConnectedAppsId });
export type ConnectedAppsAddInput = typeof ConnectedAppsAddInput.Type;
export const ConnectedAppsAppInput = Schema.Struct({ app: ConnectedAppsId });
export type ConnectedAppsAppInput = typeof ConnectedAppsAppInput.Type;

const ConnectedAppsSignInTarget = { app: ConnectedAppsId, service: ConnectedAppsId };
export const ConnectedAppsSignInInput = Schema.Struct({
  ...ConnectedAppsSignInTarget,
  /** Signs in to this account again instead of adding one. */
  account: Schema.optionalKey(ConnectedAppsId),
});
export type ConnectedAppsSignInInput = typeof ConnectedAppsSignInInput.Type;
export const ConnectedAppsSaveKeyInput = Schema.Struct({
  ...ConnectedAppsSignInTarget,
  method: ConnectedAppsId,
  /** Tells accounts of one app apart. */
  label: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
  fields: Schema.Record(Schema.String, Schema.String.check(Schema.isMaxLength(32_768))),
});
export type ConnectedAppsSaveKeyInput = typeof ConnectedAppsSaveKeyInput.Type;
export const ConnectedAppsAccountInput = Schema.Struct({ account: ConnectedAppsId });
export type ConnectedAppsAccountInput = typeof ConnectedAppsAccountInput.Type;

/** A page to open in a browser. It works once, for minutes. */
export const ConnectedAppsOpenResult = Schema.Struct({ url: Schema.String });
export type ConnectedAppsOpenResult = typeof ConnectedAppsOpenResult.Type;

const CONNECTED_APPS_ERROR_MESSAGES = {
  add_failed: "This app could not be added.",
  key_refused: "The app did not accept this key.",
  not_running: "Connected apps are not running yet.",
  open_failed: "Could not make a sign-in link. Try again.",
  runs_elsewhere: "Another of your machines already runs connected apps.",
  still_used: "Something still uses this. Stop it in Executor first.",
  store_failed: "Could not save this on the machine.",
  unanswered: "Connected apps did not answer.",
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
