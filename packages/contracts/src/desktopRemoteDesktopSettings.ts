import * as Schema from "effect/Schema";
export const DesktopRemoteDesktopSetting = Schema.Literals([
  "clipboard",
  "files",
  "virtual-display",
  "audio",
  "direct-wireless",
  "remote",
  "internet",
]);
export const DesktopRemoteDesktopCommand = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("lifecycle"),
    value: Schema.Literals(["with-t3", "persistent"]),
  }),
  Schema.Struct({
    action: Schema.Literals([
      "enable",
      "disable",
      "permissions",
      "pair",
      "cancel-pairing",
      "forget-devices",
    ]),
  }),
  Schema.Struct({
    action: Schema.Literal("setting"),
    key: DesktopRemoteDesktopSetting,
    value: Schema.Boolean,
  }),
]);
export type DesktopRemoteDesktopCommand = typeof DesktopRemoteDesktopCommand.Type;
export const DesktopRemoteDesktopState = Schema.Struct({
  available: Schema.optionalKey(Schema.Boolean),
  inUse: Schema.optionalKey(Schema.Boolean),
  lifecycle: Schema.Literals(["with-t3", "persistent"]),
  enabled: Schema.Boolean,
  ready: Schema.Boolean,
  pairing: Schema.Boolean,
  preferences: Schema.Struct({
    clipboard: Schema.Boolean,
    // A background host from an older app keeps running through an update.
    files: Schema.optionalKey(Schema.Boolean),
    "virtual-display": Schema.Boolean,
    audio: Schema.Boolean,
    "direct-wireless": Schema.Boolean,
    remote: Schema.Boolean,
    internet: Schema.Boolean,
  }),
  permissions: Schema.NullOr(
    Schema.Struct({
      screenRecording: Schema.Boolean,
      accessibility: Schema.Boolean,
    }),
  ),
});
export type DesktopRemoteDesktopState = typeof DesktopRemoteDesktopState.Type;
