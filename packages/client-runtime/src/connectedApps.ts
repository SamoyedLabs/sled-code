import type { ConnectedAppsError, ConnectedAppsStatus } from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";

import { errorDisplayMessage } from "./errors/translatable.ts";

export const CONNECTED_APPS_PURPOSE = msg(
  "Sign in to Gmail, Linear, Notion and other apps once, and every agent can use them.",
);

const OFF: Record<"off" | "elsewhere" | "unsupported", string> = {
  off: msg("Needs about 500 MB of disk space, and 1 GB of memory while it is on."),
  elsewhere: msg("Another of your machines runs them. Agents here use them too."),
  unsupported: msg(
    "They can’t run on this machine. Turn them on from another machine, then sync both.",
  ),
};

const LOCAL_ONLY: Record<NonNullable<ConnectedAppsStatus["localOnly"]>, string> = {
  not_connected: msg(
    "Only this machine can use them. Set up Sled Connect here to share them and open them from other devices.",
  ),
  relay_outdated: msg(
    "Only this machine can use them. Your Sled Connect relay is too old to share them. Update it, then come back.",
  ),
  relay_unreachable: msg(
    "Only this machine can use them for now. Your Sled Connect relay didn’t answer.",
  ),
};

/** What the switch, the text under it and the open button show. */
export function connectedAppsView({ state, localOnly }: ConnectedAppsStatus, resolve: M = mSource) {
  const on = state !== "off" && state !== "elsewhere" && state !== "unsupported";
  const detail =
    state === "running"
      ? localOnly === null
        ? msg("Running. Your synced machines use them too.")
        : LOCAL_ONLY[localOnly]
      : state === "installing"
        ? msg("Downloading. This can take a few minutes.")
        : state === "starting"
          ? msg("Starting…")
          : state === "failed"
            ? msg("They stopped or couldn’t start. This machine keeps trying.")
            : OFF[state];
  return {
    on,
    canChange: on || state === "off",
    detail: resolve(detail),
    /** Whether a browser on another device reaches the page as well. */
    opens: state !== "running" ? null : localOnly === null ? "anywhere" : "on_this_machine",
  } as const;
}

const FAILURES: Record<ConnectedAppsError["reason"], string> = {
  not_running: msg("They aren’t running yet. Try again in a moment."),
  open_failed: msg("Couldn’t open your apps. Try again."),
  runs_elsewhere: OFF.elsewhere,
  store_failed: msg("Couldn’t save this on the machine. Try again."),
  unsupported: OFF.unsupported,
};

export function connectedAppsFailureMessage(failure: unknown, resolve: M = mSource): string {
  if (typeof failure === "object" && failure !== null && "_tag" in failure) {
    if (failure._tag === "ConnectedAppsError") {
      return resolve(FAILURES[(failure as ConnectedAppsError).reason]);
    }
    if (failure._tag === "EnvironmentAuthorizationError") {
      const message = errorDisplayMessage(failure, resolve);
      if (message !== null) return message;
    }
  }
  return resolve(msg("Couldn’t save this. Try again."));
}
