import * as Schema from "effect/Schema";
import {
  RELAY_LIVE_CARD_VERSION,
  RelayAgentActivityState,
  RelayDeviceRegistrationRequest,
  type RelayDeliveryResult,
  RelayLiveActivityContent,
  RelayLiveActivityRegistrationRequest,
  RelayLiveCard,
} from "@t3tools/contracts/relay";
import {
  clip,
  clipMiddle,
  FINISHED_CARD_MS,
  isFinishedActivity,
  isWorkingActivity,
  liveActivityCard,
  liveActivityExpiresAt,
} from "@t3tools/shared/liveActivityCard";
import { type Apns, type ApnsOutcome } from "./apns.ts";
import { RelayError } from "./config.ts";
import { workerIsoDate, workerNow, workerSleep } from "./platform.ts";
import type { EnvironmentRow } from "./store.ts";

const decodeRegistration = Schema.decodeUnknownSync(RelayLiveActivityRegistrationRequest);
const decodeDevice = Schema.decodeUnknownSync(
  Schema.fromJsonString(RelayDeviceRegistrationRequest),
);
const decodeState = Schema.decodeUnknownSync(Schema.fromJsonString(RelayAgentActivityState));
const decodeCard = Schema.decodeUnknownSync(Schema.fromJsonString(RelayLiveCard));
const decodeContent = Schema.decodeUnknownSync(Schema.fromJsonString(RelayLiveActivityContent));

// Hosts repeat a working chat every 4 minutes, so a card that hears nothing for 10 lost its host.
// The relay asks a quiet host long before that. This is for a host without a tunnel, and for the
// phone, which counts by itself while it is offline.
const STALE_SECONDS = 10 * 60;
const QUIET_SECONDS = 45;
/** Stored as when a host last spoke, once it does not answer. */
const GONE = 0;
/** A restart or a change of network is over by the time a host is asked again. */
const ASK_AGAIN_MS = 20_000;
const RENEW_SECONDS = 3 * 60;
/** Longer than a signed update stays valid. */
const CLEARED_SECONDS = 10 * 60;
const MAX_PAYLOAD_BYTES = 4096;
const HOST_LENGTH = 48;
const FINISHED_SECONDS = FINISHED_CARD_MS / 1000;
/** Unpopulated cards dismiss well before iOS's 10-minute local stale timer flips them to lost. */
const UNPOPULATED_SECONDS = 2 * 60;
/** How long the island shows a finished chat before only the Lock Screen keeps it. */
export const FINISHED_ISLAND_MS = 12_000;

/** What the card says aloud when it changes, for one chat. */
export interface CardAlert {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly body: string;
  readonly wanted: (device: RelayDeviceRegistrationRequest) => boolean;
}

interface CardRow {
  readonly device_id: string;
  readonly user_id: string;
  readonly push_token: string;
  readonly content_json: string | null;
  /** The last push's own timestamp, in seconds. iOS ignores a push that is not newer. */
  readonly sent_at: number;
  /** When the phone starts to say it lost the host. Null for a card that does not move. */
  readonly stale_at: number | null;
  readonly registration_json: string;
}

interface CurrentCard {
  readonly card: RelayLiveCard | null;
  /** When a host last spoke for the work on the card. Null when nothing on it is working. */
  readonly heardAt: number | null;
}

export interface CardUpdate {
  readonly deliveries: ReadonlyArray<RelayDeliveryResult>;
  /** Phones where the card itself just made the sound for this alert. */
  readonly alerted: ReadonlySet<string>;
  readonly retry: boolean;
  /** Links to the chats whose steps a phone is showing. */
  readonly stepsOf: ReadonlyArray<string>;
  /** Cards that just finished, to clear from the island after a moment. */
  readonly finished: ReadonlyArray<{ readonly deviceId: string; readonly sentAt: number }>;
}

const NOTHING_SENT: CardUpdate = {
  deliveries: [],
  alerted: new Set(),
  retry: false,
  stepsOf: [],
  finished: [],
};

const sameChat = (
  a: Pick<RelayLiveCard, "environmentId" | "threadId">,
  b: Pick<RelayLiveCard, "environmentId" | "threadId">,
) => a.environmentId === b.environmentId && a.threadId === b.threadId;

const isOpen = (card: RelayLiveCard) => card.scene !== "done" && card.scene !== "failed";
const isMoving = (card: RelayLiveCard) => card.scene === "work" || card.scene === "many";

/** Each trims a little more from a card whose words do not fit, least important first. */
const TRIMS: ReadonlyArray<(content: RelayLiveActivityContent) => RelayLiveActivityContent> = [
  (content) => ({
    ...content,
    was: content.was && {
      ...content.was,
      others: [],
      ...(content.was.detail === undefined ? {} : { detail: clip(content.was.detail, 40) }),
    },
  }),
  (content) => ({
    ...content,
    now: {
      ...content.now,
      others: content.now.others.map((other) => ({ ...other, title: clip(other.title, 20) })),
      ...(content.now.detail === undefined
        ? {}
        : {
            detail: (content.now.requestKind === "command" ? clipMiddle : clip)(
              content.now.detail,
              80,
            ),
          }),
    },
  }),
  (content) => ({ ...content, was: null }),
];

interface Push {
  readonly event: "update" | "end";
  readonly timestamp: number;
  readonly content: RelayLiveActivityContent | null;
  readonly alert?: { readonly title: string; readonly body: string };
  readonly staleDate?: number;
  readonly dismissalDate?: number;
}

function payloadFor(push: Push): string {
  const encode = (content: RelayLiveActivityContent | null) =>
    JSON.stringify({
      aps: {
        timestamp: push.timestamp,
        event: push.event,
        ...(content === null
          ? {}
          : { "content-state": { name: "AgentActivity", props: JSON.stringify(content) } }),
        ...(push.staleDate === undefined ? {} : { "stale-date": push.staleDate }),
        ...(push.dismissalDate === undefined ? {} : { "dismissal-date": push.dismissalDate }),
        ...(push.alert === undefined ? {} : { alert: { ...push.alert, sound: "default" } }),
      },
    });
  let { content } = push;
  let payload = encode(content);
  for (const trim of TRIMS) {
    if (content === null || new TextEncoder().encode(payload).byteLength <= MAX_PAYLOAD_BYTES)
      break;
    content = trim(content);
    payload = encode(content);
  }
  return payload;
}

export class RelayLiveActivities {
  private readonly db: D1Database;
  private readonly apns: Apns | null;
  constructor(db: D1Database, apns: Apns | null) {
    this.db = db;
    this.apns = apns;
  }

  /**
   * Keeps a chat's latest state for the card. Null means there is nothing left to show. Answers
   * false for an update signed no later than the one it has, which can only be a repeat.
   */
  async record(
    environment: EnvironmentRow,
    threadId: string,
    state: RelayAgentActivityState | null,
    signedAt: number,
  ): Promise<boolean> {
    const now = Math.floor(workerNow() / 1000);
    const expiresAt =
      state === null ? now + CLEARED_SECONDS : Math.floor(liveActivityExpiresAt(state) / 1000);
    if (!Number.isFinite(expiresAt)) throw new RelayError(400, "invalid_request");
    const written = await this.db
      .prepare(
        "INSERT INTO agent_activity(environment_id,thread_id,state_json,signed_at,heard_at,expires_at) VALUES (?,?,?,?,?,?) ON CONFLICT(environment_id,thread_id) DO UPDATE SET state_json=excluded.state_json,signed_at=excluded.signed_at,heard_at=excluded.heard_at,expires_at=excluded.expires_at WHERE excluded.signed_at>agent_activity.signed_at",
      )
      .bind(
        environment.id,
        threadId,
        state === null ? null : JSON.stringify(state),
        signedAt,
        now,
        expiresAt,
      )
      .run();
    return written.meta.changes === 1;
  }

  async card(userId: string): Promise<RelayLiveCard | null> {
    return (await this.current(userId)).card;
  }

  private async current(userId: string): Promise<CurrentCard> {
    const now = workerNow();
    const seconds = Math.floor(now / 1000);
    const { results } = await this.db
      .prepare(
        "SELECT state_json,heard_at,label FROM agent_activity JOIN environments ON environments.id=environment_id WHERE user_id=? AND revoked=0 AND expires_at > ? AND state_json IS NOT NULL",
      )
      .bind(userId, seconds)
      .all<{ state_json: string; heard_at: number; label: string }>();
    const chats = results.map((row) => ({
      state: decodeState(row.state_json),
      heardAt: row.heard_at,
      host: row.label,
    }));
    // A host that went silent leaves the card to the others. Alone, it stays and the card says so.
    const heard = chats.filter(
      ({ state, heardAt }) => !isWorkingActivity(state) || seconds < heardAt + STALE_SECONDS,
    );
    const shown = heard.some(({ state }) => !isFinishedActivity(state)) ? heard : chats;
    const working = shown.filter(({ state }) => isWorkingActivity(state));
    const heardAt = working.length === 0 ? null : Math.max(...working.map((chat) => chat.heardAt));
    const card = liveActivityCard(
      shown.map(({ state }) => state),
      now,
    );
    const hosts = new Map(working.map(({ state, host }) => [state.environmentId, host]));
    const [host] = hosts.size === 1 ? hosts.values() : [];
    const named = card &&
      isMoving(card) && {
        ...card,
        ...(host ? { host: clip(host, HOST_LENGTH) } : {}),
        ...(heardAt !== null && seconds >= heardAt + STALE_SECONDS
          ? { scene: "lost" as const }
          : {}),
      };
    return {
      // Reads the same as one that was stored, so an unchanged card is recognized.
      card: card && decodeCard(JSON.stringify(named || card)),
      heardAt,
    };
  }

  /** Asks each quiet host with work on a card whether it is still there, and tells the phones. */
  async checkHosts(reaches: (hostname: string) => Promise<boolean>): Promise<void> {
    const now = Math.floor(workerNow() / 1000);
    const { results } = await this.db
      .prepare(
        "SELECT environment_id,environments.user_id,hostname,state_json,heard_at FROM agent_activity JOIN environments ON environments.id=environment_id WHERE revoked=0 AND tunnel_id IS NOT NULL AND expires_at > ? AND state_json IS NOT NULL AND environments.user_id IN (SELECT user_id FROM live_activities)",
      )
      .bind(now)
      .all<{
        environment_id: string;
        user_id: string;
        hostname: string;
        state_json: string;
        heard_at: number;
      }>();
    const hosts = new Map<string, { hostname: string; userId: string; heardAt: number }>();
    for (const row of results) {
      if (!isWorkingActivity(decodeState(row.state_json))) continue;
      const heardAt = Math.max(row.heard_at, hosts.get(row.environment_id)?.heardAt ?? GONE);
      hosts.set(row.environment_id, { hostname: row.hostname, userId: row.user_id, heardAt });
    }
    const changed = await Promise.all(
      [...hosts].map(async ([environmentId, { hostname, userId, heardAt }]) => {
        if (now - heardAt < QUIET_SECONDS) return null;
        const wasGone = heardAt === GONE;
        let answers = await reaches(hostname);
        if (!answers && !wasGone) {
          await workerSleep(ASK_AGAIN_MS);
          answers = await reaches(hostname);
        }
        if (answers !== wasGone) return null;
        // Only if the host has not spoken for itself in the meantime.
        const { meta } = await this.db
          .prepare("UPDATE agent_activity SET heard_at=? WHERE environment_id=? AND heard_at<=?")
          .bind(answers ? Math.floor(workerNow() / 1000) : GONE, environmentId, heardAt)
          .run();
        return meta.changes > 0 ? userId : null;
      }),
    );
    for (const userId of new Set(changed)) if (userId !== null) await this.update(userId, null);
  }

  /** Takes an unlinked host's chats off the card, since it can no longer do so itself. */
  async forgetEnvironment(userId: string, environmentId: string): Promise<void> {
    await this.db
      .prepare("DELETE FROM agent_activity WHERE environment_id=?")
      .bind(environmentId)
      .run();
    await this.update(userId, null);
  }

  /** Remembers the card a phone just started, then brings it up to date. */
  async register(
    userId: string,
    input: unknown,
  ): Promise<"registered" | "missing-device" | "unsupported"> {
    const { deviceId, activityPushToken, cardVersion } = decodeRegistration(input);
    if (cardVersion !== RELAY_LIVE_CARD_VERSION) return "unsupported";
    const device = await this.db
      .prepare("SELECT id FROM devices WHERE id=? AND user_id=?")
      .bind(deviceId, userId)
      .first();
    if (!device) return "missing-device";
    await this.db
      .prepare(
        // The app repeats this each time it opens. The same card keeps what it was last sent.
        "INSERT INTO live_activities(device_id,user_id,push_token,content_json,sent_at) VALUES (?,?,?,NULL,?) ON CONFLICT(device_id) DO UPDATE SET user_id=excluded.user_id,push_token=excluded.push_token,content_json=NULL,sent_at=excluded.sent_at,stale_at=NULL WHERE live_activities.push_token<>excluded.push_token",
      )
      .bind(deviceId, userId, activityPushToken, Math.floor(workerNow() / 1000) - 1)
      .run();
    await this.update(userId, null);
    return "registered";
  }

  private async rows(userId: string): Promise<CardRow[]> {
    const { results } = await this.db
      .prepare(
        "SELECT live_activities.*,devices.registration_json FROM live_activities JOIN devices ON devices.id=live_activities.device_id WHERE live_activities.user_id=?",
      )
      .bind(userId)
      .all<CardRow>();
    return results;
  }

  async update(userId: string, alert: CardAlert | null): Promise<CardUpdate> {
    const { apns } = this;
    if (apns === null) return NOTHING_SENT;
    const rows = await this.rows(userId);
    if (rows.length === 0) return NOTHING_SENT;
    const current = await this.current(userId);
    const { card } = current;
    const sent = (
      await Promise.all(rows.map((row) => this.bring(apns, row, current, alert)))
    ).filter((item) => item !== null);
    return {
      deliveries: sent.map(({ outcome }) => outcome.result),
      alerted: new Set(
        sent.flatMap(({ alerted, outcome }) =>
          alerted && outcome.result.ok ? [outcome.result.deviceId] : [],
        ),
      ),
      retry: sent.some(({ outcome }) => outcome.retry),
      stepsOf:
        card !== null && isMoving(card)
          ? [card.deepLink, ...card.others.map((other) => other.deepLink)]
          : [],
      finished: sent.flatMap(({ outcome, finishedAt }) =>
        finishedAt !== null && outcome.result.ok
          ? [{ deviceId: outcome.result.deviceId, sentAt: finishedAt }]
          : [],
      ),
    };
  }

  /** Sends one phone the current card, if what it shows is old or about to go stale. */
  private async bring(
    apns: Apns,
    row: CardRow,
    { card, heardAt }: CurrentCard,
    alert: CardAlert | null,
  ) {
    const device = decodeDevice(row.registration_json);
    const now = Math.floor(workerNow() / 1000);
    const last = row.content_json === null ? null : decodeContent(row.content_json);
    // A new card waits for the chat it was started for, not for one that ended before it.
    if (last === null && alert === null && (card === null || !isOpen(card))) {
      if (now - row.sent_at < UNPOPULATED_SECONDS) return null;
      return { outcome: await this.end(apns, row, null, now), alerted: false, finishedAt: null };
    }
    if (card === null) {
      const outcome = await this.end(apns, row, last, now);
      return { outcome, alerted: false, finishedAt: null };
    }
    const staleAt = isMoving(card) && heardAt !== null ? heardAt + STALE_SECONDS : null;
    const lost = last !== null && row.stale_at !== null && now >= row.stale_at;
    const changed = last === null || JSON.stringify(last.now) !== JSON.stringify(card);
    const renews = isMoving(card) && heardAt !== null && heardAt - row.sent_at >= RENEW_SECONDS;
    if (!changed && !lost && !renews) return null;
    // A phone's first card opens on the plain working dog, whatever comes next.
    const was: RelayLiveCard =
      last === null
        ? { ...card, scene: "work", step: undefined, previousStep: undefined, others: [] }
        : lost
          ? { ...last.now, scene: "lost" }
          : last.now;
    const rolled =
      was.scene === "work" &&
      card.scene === "work" &&
      sameChat(was, card) &&
      JSON.stringify(was.step) !== JSON.stringify(card.step);
    const content: RelayLiveActivityContent =
      last !== null && !changed && !lost
        ? last
        : {
            now: card,
            was,
            sequence: (last?.sequence ?? 0) + 1,
            rolls: (last?.rolls ?? 0) + (rolled ? 1 : 0),
            sentAt: workerIsoDate(),
          };
    const rings =
      alert !== null &&
      !isMoving(card) &&
      sameChat(alert, card) &&
      content !== last &&
      alert.wanted(device);
    const timestamp = Math.max(now, row.sent_at + 1);
    const claimed = await this.db
      .prepare(
        "UPDATE live_activities SET content_json=?,sent_at=?,stale_at=? WHERE device_id=? AND push_token=? AND sent_at=?",
      )
      .bind(JSON.stringify(content), timestamp, staleAt, row.device_id, row.push_token, row.sent_at)
      .run();
    // Another host's update got there first, and read the same chats this one would have shown.
    if (claimed.meta.changes !== 1) return null;
    const outcome = await this.push(apns, row, device, rings || was.scene !== card.scene, {
      event: "update",
      timestamp,
      content,
      ...(staleAt === null ? {} : { staleDate: staleAt }),
      ...(rings ? { alert: { title: alert.title, body: alert.body } } : {}),
    });
    if (!outcome.result.ok && !outcome.dead) {
      await this.db
        .prepare(
          "UPDATE live_activities SET content_json=?,sent_at=?,stale_at=? WHERE device_id=? AND push_token=? AND sent_at=?",
        )
        .bind(row.content_json, row.sent_at, row.stale_at, row.device_id, row.push_token, timestamp)
        .run();
    }
    return { outcome, alerted: rings, finishedAt: card.scene === "done" ? timestamp : null };
  }

  /** Clears a finished chat from the island, unless the card has moved on since. */
  async endFinished(finished: CardUpdate["finished"]): Promise<void> {
    const { apns } = this;
    if (apns === null) return;
    for (const { deviceId, sentAt } of finished) {
      const row = await this.db
        .prepare(
          "SELECT live_activities.*,devices.registration_json FROM live_activities JOIN devices ON devices.id=live_activities.device_id WHERE device_id=? AND sent_at=?",
        )
        .bind(deviceId, sentAt)
        .first<CardRow>();
      if (row?.content_json)
        await this.end(apns, row, decodeContent(row.content_json), sentAt + FINISHED_SECONDS);
    }
  }

  /** Ends newly armed cards that never received an active chat before iOS marks them stale. */
  async endUnpopulated(): Promise<void> {
    const now = Math.floor(workerNow() / 1000);
    const { results } = await this.db
      .prepare(
        "SELECT DISTINCT user_id FROM live_activities WHERE content_json IS NULL AND sent_at < ?",
      )
      .bind(now - UNPOPULATED_SECONDS)
      .all<{ user_id: string }>();
    for (const { user_id } of results) await this.update(user_id, null);
  }

  /** Ends cards nothing will update again, such as a failed chat nobody retried. */
  async endIdle(): Promise<void> {
    const now = Math.floor(workerNow() / 1000);
    await this.db.prepare("DELETE FROM agent_activity WHERE expires_at < ?").bind(now).run();
    const { results } = await this.db
      .prepare("SELECT DISTINCT user_id FROM live_activities WHERE sent_at < ?")
      .bind(now - FINISHED_SECONDS)
      .all<{ user_id: string }>();
    for (const { user_id } of results) await this.update(user_id, null);
    // iOS ends every card after 12 hours, and a card that never got an update has no chat.
    await this.db
      .prepare("DELETE FROM live_activities WHERE sent_at < ?")
      .bind(now - 12 * 60 * 60)
      .run();
  }

  private async end(
    apns: Apns,
    row: CardRow,
    content: RelayLiveActivityContent | null,
    dismissalDate: number,
  ): Promise<ApnsOutcome> {
    const outcome = await this.push(apns, row, decodeDevice(row.registration_json), true, {
      event: "end",
      timestamp: Math.max(Math.floor(workerNow() / 1000), row.sent_at + 1),
      content,
      dismissalDate,
    });
    if (outcome.result.ok) await this.forget(row);
    return outcome;
  }

  private async forget(row: CardRow): Promise<void> {
    await this.db
      .prepare("DELETE FROM live_activities WHERE device_id=? AND push_token=?")
      .bind(row.device_id, row.push_token)
      .run();
  }

  private async push(
    apns: Apns,
    row: CardRow,
    device: RelayDeviceRegistrationRequest,
    /** Apple meters urgent updates. A new step can wait for a quiet moment instead. */
    urgent: boolean,
    push: Push,
  ): Promise<ApnsOutcome> {
    const outcome = await apns.send({
      deviceId: row.device_id,
      token: row.push_token,
      sandbox: device.apsEnvironment === "sandbox",
      kind: push.event === "end" ? "live_activity_end" : "live_activity_update",
      headers: {
        "apns-topic": `${device.bundleId ?? ""}.push-type.liveactivity`,
        "apns-push-type": "liveactivity",
        "apns-priority": urgent ? "10" : "5",
        "apns-expiration": String(push.timestamp + (urgent ? 4 * 60 * 60 : STALE_SECONDS)),
      },
      payload: payloadFor(push),
    });
    if (outcome.dead) await this.forget(row);
    return outcome;
  }
}
