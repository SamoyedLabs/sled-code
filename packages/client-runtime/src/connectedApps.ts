import type {
  ConnectedApp,
  ConnectedAppsError,
  ConnectedAppSignInMethod,
  ConnectedAppsStatus,
} from "@t3tools/contracts";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import { errorDisplayMessage } from "./errors/translatable.ts";

/** The page with the connected apps, saved keys, secret providers and synced machines. */
export const APPS_AND_LOGINS = msg("Apps & logins");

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
    /** Whether there are apps to show and change, wherever they run. */
    usable: state === "running" || state === "elsewhere",
    /** Whether a sign-in page also opens in a browser on another device. */
    opensAnywhere: state === "elsewhere" || (state === "running" && localOnly === null),
  } as const;
}

/** Executor's name for an account that nobody named. */
const UNNAMED_ACCOUNT = "Default";
export const connectedAppAccountLabel = (label: string, resolve: M = mSource) =>
  label === UNNAMED_ACCOUNT ? resolve(msg("Signed in")) : label;

/** What a row says about an app, and whether agents have to wait for the user. */
export function connectedAppSummary({ services }: ConnectedApp, resolve: M = mSource) {
  const accounts = services.flatMap((service) => service.accounts);
  const waiting =
    accounts.some(({ works }) => !works) ||
    services.some((service) => service.accounts.length === 0);
  const text = accounts.some(({ works }) => !works)
    ? msg("Sign in again")
    : waiting
      ? msg("Not signed in")
      : accounts.length === 0
        ? msg("Ready. It needs no account.")
        : msg`${plural(
            { count: accounts.length },
            {
              one: part`${{ count: accounts.length }} account`,
              other: part`${{ count: accounts.length }} accounts`,
            },
          )}`;
  return {
    text:
      !waiting && accounts.length === 1
        ? connectedAppAccountLabel(accounts[0]!.label, resolve)
        : resolve(text),
    waiting,
  };
}

export const connectedAppMethodLabel = (method: ConnectedAppSignInMethod, resolve: M = mSource) =>
  method.type === "browser"
    ? resolve(msg("Sign in with your browser"))
    : (method.label ?? resolve(msg("API key")));

/** What to know before choosing a way to sign in. */
export const connectedAppMethodHint = (method: ConnectedAppSignInMethod, resolve: M = mSource) =>
  method.type === "browser" && method.needsClient
    ? resolve(msg("You need an OAuth client of your own from this service for that."))
    : null;

/** A form label from a field's name in the app's code, such as `accountId`. */
export function connectedAppFieldLabel(name: string) {
  const words = name
    .replaceAll(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replaceAll(/[_-]+/gu, " ")
    .toLowerCase()
    .replaceAll(/\b(?:api|id|url)\b/gu, (word) => word.toUpperCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const connectedAppKeyReady = (
  method: Extract<ConnectedAppSignInMethod, { type: "key" }>,
  values: Readonly<Record<string, string>>,
) =>
  method.fields.every(({ name, required }) => !required || (values[name] ?? "").trim() !== "") &&
  Object.values(values).some((value) => value.trim() !== "");

const FAILURES: Record<ConnectedAppsError["reason"], string> = {
  add_failed: msg("Couldn’t add this app. Try again."),
  key_refused: msg("The app didn’t accept this. Check it and try again."),
  not_running: msg("They aren’t running yet. Try again in a moment."),
  open_failed: msg("Couldn’t open the sign-in page. Try again."),
  runs_elsewhere: OFF.elsewhere,
  still_used: msg("Something still uses this. Open Executor to stop it first."),
  store_failed: msg("Couldn’t save this on the machine. Try again."),
  unanswered: msg("Your apps didn’t answer. Try again in a moment."),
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
