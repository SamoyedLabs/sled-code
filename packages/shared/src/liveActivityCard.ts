import type { RelayAgentActivityState, RelayLiveCard } from "@t3tools/contracts/relay";

/** How long a finished chat stays on the card, or beside the ones still working. */
export const FINISHED_CARD_MS = 15 * 60 * 1000;
// A host that dies never says its work ended, so a chat it stopped mentioning drops off by itself.
const WORKING_TTL_MS = 2 * 60 * 60 * 1000;
const WAITING_TTL_MS = 24 * 60 * 60 * 1000;

// Apple caps a payload at 4 KB, and each update carries two cards.
const TITLE_LENGTH = 80;
const DETAIL_LENGTH = 200;
const CHOICE_LENGTH = 40;
// The card has four rows, and the leading chat takes one.
const OTHERS = 3;

/** Shortens words without cutting an emoji in half, which would make the message unreadable. */
export const clip = (text: string, max: number) =>
  text.length <= max
    ? text
    : `${text
        .slice(0, max - 1)
        .replace(/[\uD800-\uDBFF]$/u, "")
        .trimEnd()}…`;

/** Shortens a command. Its end can matter more than its middle, so both ends stay. */
export const clipMiddle = (text: string, max: number) => {
  if (text.length <= max) return text;
  const tail = Math.floor((max - 1) / 2);
  return `${clip(text, max - tail).trimEnd()}${text.slice(-tail).replace(/^[\uDC00-\uDFFF]/u, "")}`;
};

const isWaiting = (state: RelayAgentActivityState) =>
  state.phase === "waiting_for_approval" || state.phase === "waiting_for_input";
export const isFinishedActivity = (state: Pick<RelayAgentActivityState, "phase">) =>
  state.phase === "completed" || state.phase === "failed";

/** Whether a host keeps repeating this state, so silence means the host is gone. */
export const isWorkingActivity = (state: RelayAgentActivityState) =>
  !isWaiting(state) && !isFinishedActivity(state);

/** When a chat no longer belongs on any card, in epoch milliseconds. */
export function liveActivityExpiresAt(
  state: Pick<RelayAgentActivityState, "phase" | "updatedAt">,
): number {
  const ttl =
    state.phase === "completed" || state.phase === "failed"
      ? FINISHED_CARD_MS
      : state.phase === "waiting_for_approval" || state.phase === "waiting_for_input"
        ? WAITING_TTL_MS
        : WORKING_TTL_MS;
  return Date.parse(state.updatedAt) + ttl;
}

function sceneFor(hero: RelayAgentActivityState, alone: boolean): RelayLiveCard["scene"] {
  switch (hero.phase) {
    case "waiting_for_approval":
      return "approve";
    case "waiting_for_input":
      return hero.requestKind === "secret" || hero.requestKind === "secrets" ? "secret" : "ask";
    case "failed":
      return alone ? "failed" : "many";
    case "completed":
      return "done";
    default:
      return alone ? "work" : "many";
  }
}

/**
 * One card for everything the user's agents are doing. A chat that waits on the user takes the
 * whole card, since that is the one thing they can act on; otherwise the newest work leads.
 */
export function liveActivityCard(
  states: ReadonlyArray<RelayAgentActivityState>,
  now: number,
): RelayLiveCard | null {
  const current = states
    .filter((state) => liveActivityExpiresAt(state) > now)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // The first to ask stays until it is answered, so its buttons never change under a finger.
  const waiting = current.filter(isWaiting).reverse();
  const working = current.filter(isWorkingActivity);
  const finished = current.filter(isFinishedActivity);
  // The longest-running chat leads, so the card does not swap chats each time one takes a step.
  const lead = [...working].sort(
    (a, b) =>
      Number(b.pinned === true) - Number(a.pinned === true) ||
      (a.startedAt ?? a.updatedAt).localeCompare(b.startedAt ?? b.updatedAt),
  );
  const hero = waiting[0] ?? lead[0] ?? finished[0];
  if (hero === undefined) return null;
  const failed = finished.filter((state) => state.phase === "failed");
  const pinned = lead.filter((state) => state.pinned === true);
  const beside = [...waiting, ...pinned, ...failed, ...lead, ...finished].filter(
    (state, index, all) => state !== hero && all.indexOf(state) === index,
  );
  const scene = sceneFor(
    hero,
    isFinishedActivity(hero) || (working.length < 2 && (isWaiting(hero) || failed.length === 0)),
  );
  const detail = scene === "secret" ? undefined : (hero.subject ?? hero.detail);
  return {
    scene,
    environmentId: hero.environmentId,
    threadId: hero.threadId,
    title: clip(hero.threadTitle, TITLE_LENGTH),
    projectTitle: clip(hero.projectTitle, TITLE_LENGTH),
    deepLink: hero.deepLink,
    ...(hero.startedAt === undefined ? {} : { startedAt: hero.startedAt }),
    ...(hero.step === undefined ? {} : { step: hero.step }),
    ...(hero.previousStep === undefined ? {} : { previousStep: hero.previousStep }),
    ...(detail === undefined
      ? {}
      : {
          detail: (hero.requestKind === "command" ? clipMiddle : clip)(detail, DETAIL_LENGTH),
        }),
    ...(isWaiting(hero) && hero.alertId !== undefined ? { requestId: hero.alertId } : {}),
    ...(hero.requestThreadId === undefined ? {} : { requestThreadId: hero.requestThreadId }),
    ...(hero.requestKind === undefined ? {} : { requestKind: hero.requestKind }),
    // The card has room for two. Any other number opens the chat instead.
    ...(hero.choices?.length === 2
      ? { choices: hero.choices.map((choice) => clip(choice, CHOICE_LENGTH)) }
      : {}),
    ...(scene === "many" ? { count: beside.length + 1 } : {}),
    others: (scene === "work" || scene === "done" || scene === "failed" ? [] : beside)
      .slice(0, OTHERS)
      .map((state) => ({
        title: clip(state.threadTitle, TITLE_LENGTH),
        phase: state.phase,
        ...(state.step === undefined || isWaiting(state) || isFinishedActivity(state)
          ? {}
          : { step: state.step }),
        deepLink: state.deepLink,
      })),
  };
}
