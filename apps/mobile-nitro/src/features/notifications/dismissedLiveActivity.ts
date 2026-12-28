import { t3Platform } from "../../platform/native.ts";

const FILE = "live-activity-seen.json";
// iOS ends every card after 8 hours, so one missing by then may not have been swiped away.
const LONGEST_CARD_MS = 8 * 60 * 60 * 1000;

interface SeenCard {
  readonly id: string;
  readonly firstSeenAt: number;
  readonly seenAt: number;
}

let seen: SeenCard | null | undefined;

function read(): SeenCard | null {
  if (seen !== undefined) return seen;
  try {
    const raw = t3Platform().readCacheFileSync(FILE);
    seen = raw === undefined ? null : (JSON.parse(raw) as SeenCard | null);
  } catch {
    seen = null;
  }
  return seen;
}

function write(next: SeenCard | null): void {
  seen = next;
  void t3Platform()
    .writeCacheFile(FILE, JSON.stringify(next))
    .catch(() => undefined);
}

export function noteLiveActivitySeen(id: string): void {
  const last = read();
  const now = Date.now();
  write({ id, firstSeenAt: last?.id === id ? last.firstSeenAt : now, seenAt: now });
}

export function forgetLiveActivity(): void {
  if (read() !== null) write(null);
}

/**
 * Whether the user swiped away the card for work that began at `startedAt`. iOS does not say, but
 * the relay only ends a card once its work is over, so work the last card was up for that still
 * goes on without one lost it to a swipe.
 */
export function wasLiveActivityDismissed(startedAt: string | undefined): boolean {
  const last = read();
  return (
    last !== null &&
    startedAt !== undefined &&
    Date.now() - last.firstSeenAt < LONGEST_CARD_MS &&
    Date.parse(startedAt) <= last.seenAt
  );
}
