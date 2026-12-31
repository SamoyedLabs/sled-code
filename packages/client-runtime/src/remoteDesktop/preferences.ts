import { RemoteDesktopQuality, RemoteDesktopSource } from "@t3tools/contracts/remoteDesktop";
import * as Schema from "effect/Schema";

/** How this device last used Sled Stream. */
export const DesktopPreferences = Schema.Struct({
  quality: RemoteDesktopQuality,
  audio: Schema.Boolean,
  /** Absent until chosen, since the best start differs: a phone's trackpad, a tablet's touch. */
  trackpad: Schema.optionalKey(Schema.Boolean),
  /** The display or app window last chosen on each computer, by environment. */
  sources: Schema.Record(Schema.String, RemoteDesktopSource),
  /** When each computer was last on screen, by environment. */
  opened: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
export type DesktopPreferences = typeof DesktopPreferences.Type;

export const defaultDesktopPreferences: DesktopPreferences = {
  quality: "sharp",
  audio: false,
  sources: {},
};

const isPreferences = Schema.is(DesktopPreferences);
export const readDesktopPreferences = (value: unknown) =>
  isPreferences(value) ? value : defaultDesktopPreferences;

// oxlint-disable-next-line t3code/no-em-dash-copy -- Matches the Mac host's window labels.
const macSeparator = " — ";
/** Macs label a window "App — Title"; Windows titles usually end in " - App". */
const appOf = (label: string) =>
  label.includes(macSeparator) ? label.split(macSeparator, 1)[0] : label.split(" - ").at(-1);

/**
 * Finds a saved choice again. Window ids are reused and titles follow the open document,
 * so a window only counts when its title matches or it is that app's only window.
 */
export function findDesktopSource(
  sources: readonly RemoteDesktopSource[],
  saved: RemoteDesktopSource,
): RemoteDesktopSource | undefined {
  const isWindow = saved.id.startsWith("window:");
  const kind = sources.filter(({ id }) => id.startsWith("window:") === isWindow);
  const sameId = kind.find(({ id }) => id === saved.id);
  if (sameId && (!isWindow || appOf(sameId.label) === appOf(saved.label))) return sameId;
  const sameLabel = kind.find(({ label }) => label === saved.label);
  if (sameLabel || !isWindow) return sameLabel;
  const sameApp = kind.filter(({ label }) => appOf(label) === appOf(saved.label));
  return sameApp.length === 1 ? sameApp[0] : undefined;
}
