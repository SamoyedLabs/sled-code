import * as Schema from "effect/Schema";
import {
  RelayAgentActivityPublishProofPayload,
  RelayAgentActivityPublishRequest,
  type RelayAgentActivityState,
  type RelayAgentAwarenessPreferences,
  RelayBotAttentionProof,
  RelayBotAttentionRequest,
  type RelayBotAttentionResponse,
  type RelayClientDeviceRecord,
  type RelayDeliveryResult,
  RelayDeviceRegistrationRequest,
  type RelayPublishResponse,
} from "@t3tools/contracts/relay";
import { botNotificationDeepLink } from "@t3tools/shared/agentAwareness";
import {
  chosenNotificationIcon,
  initialsNotificationIcon,
  type NotificationIcon,
} from "@t3tools/shared/notificationIcon";
import { RELAY_ACTIVITY_PUBLISH_TYP } from "@t3tools/shared/relayJwt";
import { Apns, apnsConfiguration } from "./apns.ts";
import { RelayError } from "./config.ts";
import { clip } from "@t3tools/shared/liveActivityCard";
import { type CardUpdate, FINISHED_ISLAND_MS, RelayLiveActivities } from "./liveActivities.ts";
import { workerIsoDate, workerNow, workerSleep } from "./platform.ts";
import type { PersonalRelay } from "./relay.ts";
import { hash } from "./security.ts";
import type { EnvironmentRow } from "./store.ts";

const decodeRegistration = Schema.decodeUnknownSync(RelayDeviceRegistrationRequest);
const decodeStoredRegistration = Schema.decodeUnknownSync(
  Schema.fromJsonString(RelayDeviceRegistrationRequest),
);
const decodePublish = Schema.decodeUnknownSync(RelayAgentActivityPublishRequest);
const decodePublishProof = Schema.decodeUnknownSync(RelayAgentActivityPublishProofPayload);
const decodeBotAttention = Schema.decodeUnknownSync(RelayBotAttentionRequest);
const decodeBotAttentionProof = Schema.decodeUnknownSync(RelayBotAttentionProof);

const PUSH_LIFETIME_SECONDS = 24 * 60 * 60;
const ALERT_MEMORY_SECONDS = 30 * 24 * 60 * 60;
// Apple caps a payload at 4 KB, and a thread title has no length limit of its own.
const MAX_TITLE_LENGTH = 120;
const MAX_BODY_LENGTH = 400;
// The card carries its own words in the same 4 KB, so its alert only needs a line.
const MAX_CARD_BODY_LENGTH = 100;

type AlertPreference = Exclude<
  keyof RelayAgentAwarenessPreferences,
  "liveActivitiesEnabled" | "notificationsEnabled"
>;

interface DeviceRow {
  readonly id: string;
  readonly push_token: string | null;
  readonly registration_json: string;
  readonly updated_at: string;
}

interface Alert {
  readonly id: string;
  readonly preference: AlertPreference;
  readonly title: string;
  readonly body: string;
  /** Later alerts for the same work replace this one on the Lock Screen. */
  readonly group: string;
  /** Stands for the project or bot. Drawn unless the phone keeps a picture of the project. */
  readonly icon: NotificationIcon;
  readonly data: Record<string, string>;
}

/** Picks the color of the dot that the app's notification extension draws. */
const STATUS = {
  notifyOnApproval: "approval",
  notifyOnInput: "input",
  notifyOnCompletion: "completed",
  notifyOnFailure: "failed",
} as const satisfies Record<AlertPreference, string>;

// The dot is only a color, so a body has to say what happened when there is nothing to quote.
const ALERTS = {
  approval: { preference: "notifyOnApproval", body: "Waiting for your approval." },
  input: { preference: "notifyOnInput", body: "Waiting for your answer." },
  stale: { preference: "notifyOnInput", body: "Stopped responding. Open Sled to check on it." },
  completed: { preference: "notifyOnCompletion", body: "Finished. Open Sled to see the result." },
  failed: { preference: "notifyOnFailure", body: "Failed. Open Sled to see what went wrong." },
} as const satisfies Record<string, { preference: AlertPreference; body: string }>;

const THREAD_ALERTS = {
  waiting_for_approval: ALERTS.approval,
  waiting_for_input: ALERTS.input,
  completed: ALERTS.completed,
  failed: ALERTS.failed,
} as const satisfies Partial<Record<RelayAgentActivityState["phase"], unknown>>;

const BOT_ALERTS = {
  needs_approval: ALERTS.approval,
  needs_input: ALERTS.input,
  stale: ALERTS.stale,
  completed: ALERTS.completed,
  failed: ALERTS.failed,
} as const;

function threadAlert(state: RelayAgentActivityState): Alert | null {
  if (!(state.phase in THREAD_ALERTS)) return null;
  const { preference, body } = THREAD_ALERTS[state.phase as keyof typeof THREAD_ALERTS];
  const group = `${state.environmentId}:${state.threadId}`;
  return {
    id: `${group}:${state.phase}:${state.alertId ?? state.updatedAt}`,
    preference,
    title: state.threadTitle,
    body: state.detail ?? body,
    group,
    icon:
      chosenNotificationIcon(state.projectTitle, state.projectIcon) ??
      initialsNotificationIcon(state.projectTitle),
    data: {
      environmentId: state.environmentId,
      threadId: state.threadId,
      ...(state.projectId === undefined ? {} : { projectId: state.projectId }),
      deepLink: state.deepLink,
    },
  };
}

export class RelayNotifications {
  private readonly relay: PersonalRelay;
  private readonly db: D1Database;
  private readonly apns: Apns | null;
  readonly cards: RelayLiveActivities;
  /** Runs work after the response, as the Worker's `waitUntil` does. */
  private readonly later: (work: Promise<unknown>) => void;
  constructor(relay: PersonalRelay, later: (work: Promise<unknown>) => void = () => {}) {
    this.relay = relay;
    this.db = relay.store.db;
    this.later = later;
    const configuration = apnsConfiguration(relay.env);
    this.apns = configuration && new Apns(this.db, configuration);
    this.cards = new RelayLiveActivities(this.db, this.apns);
  }

  async register(userId: string, input: unknown) {
    const device = decodeRegistration(input);
    const { pushToken, ...registration } = device;
    if (pushToken) {
      // A reinstall registers the same phone under a new id, which would alert it twice.
      await this.db
        .prepare("DELETE FROM devices WHERE push_token=? AND id<>?")
        .bind(pushToken, device.deviceId)
        .run();
    }
    await this.db
      .prepare(
        // A token lookup can fail on the phone, so a missing one keeps the last known token.
        "INSERT INTO devices(id,user_id,push_token,registration_json,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id,push_token=COALESCE(excluded.push_token,devices.push_token),registration_json=excluded.registration_json,updated_at=excluded.updated_at",
      )
      .bind(
        device.deviceId,
        userId,
        pushToken ?? null,
        JSON.stringify(registration),
        workerIsoDate(),
      )
      .run();
    return { ok: true };
  }

  async unregister(userId: string, deviceId: string) {
    for (const [table, column] of [
      ["live_activities", "device_id"],
      ["devices", "id"],
    ])
      await this.db
        .prepare(`DELETE FROM ${table} WHERE ${column}=? AND user_id=?`)
        .bind(deviceId, userId)
        .run();
    return { ok: true };
  }

  private async devices(userId: string) {
    const { results } = await this.db
      .prepare("SELECT * FROM devices WHERE user_id=? ORDER BY updated_at DESC")
      .bind(userId)
      .all<DeviceRow>();
    return results.map((row) => ({
      row,
      registration: decodeStoredRegistration(row.registration_json),
    }));
  }

  async list(userId: string): Promise<{ devices: RelayClientDeviceRecord[] }> {
    const devices = await this.devices(userId);
    return {
      devices: devices.map(({ row, registration: { preferences, ...device } }) => ({
        deviceId: device.deviceId,
        label: device.label,
        platform: device.platform,
        iosMajorVersion: device.iosMajorVersion ?? null,
        appVersion: device.appVersion ?? null,
        notifications: {
          enabled: preferences.notificationsEnabled,
          notifyOnApproval: preferences.notifyOnApproval,
          notifyOnInput: preferences.notifyOnInput,
          notifyOnCompletion: preferences.notifyOnCompletion,
          notifyOnFailure: preferences.notifyOnFailure,
        },
        liveActivities: { enabled: preferences.liveActivitiesEnabled },
        updatedAt: row.updated_at,
      })),
    };
  }

  async publishThread(
    environment: EnvironmentRow,
    threadId: string,
    input: unknown,
  ): Promise<RelayPublishResponse> {
    const { proof } = decodePublish(input);
    // Only the signed copy of the state is used, so the body cannot say something else.
    const signed = decodePublishProof(
      await this.verified(environment, proof, RELAY_ACTIVITY_PUBLISH_TYP),
    );
    if (
      signed.environmentId !== environment.id ||
      signed.threadId !== threadId ||
      (signed.state !== null &&
        (signed.state.environmentId !== environment.id || signed.state.threadId !== threadId))
    )
      throw new RelayError(401, "invalid_activity_proof");
    const { state, environmentLabel, signedAt } = signed;
    // Only a host that does not say when it signed needs its updates remembered one by one.
    if (signedAt === undefined) await this.consume(signed);
    if (!(await this.cards.record(environment, threadId, state, signedAt ?? workerNow())))
      throw new RelayError(409, "stale_activity");
    if (environmentLabel !== undefined && environmentLabel !== environment.label)
      await this.db
        .prepare("UPDATE environments SET label=? WHERE id=?")
        .bind(environmentLabel, environment.id)
        .run();
    const alert = state === null ? null : threadAlert(state);
    let cards: CardUpdate | undefined;
    const deliveries = await this.deliver(environment.user_id, alert, async (rings) => {
      cards = await this.cards.update(
        environment.user_id,
        rings && alert !== null && state !== null
          ? {
              environmentId: state.environmentId,
              threadId: state.threadId,
              title: clip(alert.title, MAX_TITLE_LENGTH),
              body: clip(alert.body, MAX_CARD_BODY_LENGTH),
              wanted: ({ preferences }) =>
                preferences.notificationsEnabled && preferences[alert.preference],
            }
          : null,
      );
      return cards;
    });
    const finished = cards?.finished ?? [];
    if (finished.length > 0)
      this.later(workerSleep(FINISHED_ISLAND_MS).then(() => this.cards.endFinished(finished)));
    return {
      ok: true,
      deliveries,
      showsSteps: state !== null && cards?.stepsOf.includes(state.deepLink) === true,
    };
  }

  async publishBot(
    environment: EnvironmentRow,
    input: unknown,
  ): Promise<RelayBotAttentionResponse> {
    const { proof } = decodeBotAttention(input);
    const signed = decodeBotAttentionProof(
      await this.verified(environment, proof, "t3-bot-attention+jwt"),
    );
    await this.consume(signed);
    const { notification, recipientUserId } = signed;
    if (notification.target.environmentId !== environment.id)
      throw new RelayError(401, "invalid_attention_proof");
    if (recipientUserId !== environment.user_id) return { outcome: "recipient-revoked" };
    if (this.apns === null) return { outcome: "configuration-required" };
    const { phase, target } = notification;
    if (phase === "executing" || phase === "cancelled") return { outcome: "delivered" };
    const deepLink = botNotificationDeepLink(target);
    if (deepLink === null) throw new RelayError(400, "invalid_request");
    if ((await this.reachable(recipientUserId)).length === 0) return { outcome: "no-device" };
    const { preference, body } = BOT_ALERTS[phase];
    const title = notification.title ?? "Bot";
    await this.deliver(recipientUserId, {
      id: `bot:${environment.id}:${notification.eventId}`,
      preference,
      title,
      body: notification.detail ?? body,
      group: deepLink,
      icon: initialsNotificationIcon(title),
      data: { deepLink },
    });
    return { outcome: "delivered" };
  }

  async forgetOldAlerts() {
    await this.db
      .prepare("DELETE FROM alerts WHERE sent_at < ?")
      .bind(Math.floor(workerNow() / 1000) - ALERT_MEMORY_SECONDS)
      .run();
  }

  private async verified(environment: EnvironmentRow, proof: string, typ: string) {
    const claims = await this.relay.security.verify(
      proof,
      typ,
      environment.public_key,
      `t3-env:${environment.id}`,
      this.relay.issuer,
    );
    if (claims.sub !== environment.id) throw new RelayError(401, "invalid_environment_proof");
    return claims;
  }

  private consume(claims: { readonly jti: string; readonly exp: number }) {
    return this.relay.store.consumeNonce(`publish:${claims.jti}`, claims.exp);
  }

  private async reachable(userId: string) {
    return (await this.devices(userId)).flatMap(({ row, registration }) =>
      registration.platform === "ios" &&
      registration.bundleId &&
      row.push_token &&
      registration.preferences.notificationsEnabled
        ? [
            {
              id: row.id,
              token: row.push_token,
              bundleId: registration.bundleId,
              sandbox: registration.apsEnvironment === "sandbox",
              preferences: registration.preferences,
            },
          ]
        : [],
    );
  }

  /** Rings once per alert, on the card where a phone shows one and as a notification elsewhere. */
  private async deliver(
    userId: string,
    alert: Alert | null,
    updateCards?: (rings: boolean) => Promise<CardUpdate>,
  ): Promise<RelayDeliveryResult[]> {
    const { apns } = this;
    if (apns === null) return [];
    const devices =
      alert === null
        ? []
        : (await this.reachable(userId)).filter((device) => device.preferences[alert.preference]);
    const claim = alert !== null && devices.length > 0 ? await hash(alert.id) : null;
    const claimed =
      claim !== null &&
      (
        await this.db
          .prepare("INSERT OR IGNORE INTO alerts(id,sent_at) VALUES (?,?)")
          .bind(claim, Math.floor(workerNow() / 1000))
          .run()
      ).meta.changes === 1;
    try {
      const cards = await updateCards?.(claimed);
      const outcomes =
        alert !== null && claimed
          ? await this.notify(apns, alert, devices, cards?.alerted ?? new Set())
          : [];
      const deliveries = [...(cards?.deliveries ?? []), ...outcomes.map(({ result }) => result)];
      // One phone that got it is enough: a retry would alert that phone again. A card that only
      // changed in silence told nobody.
      const failed = claimed
        ? (cards?.alerted.size ?? 0) === 0 &&
          outcomes.every(({ result }) => !result.ok) &&
          outcomes.some(({ retry }) => retry)
        : cards?.retry === true && deliveries.every((delivery) => !delivery.ok);
      if (failed) throw new RelayError(503, "push_unavailable");
      return deliveries;
    } catch (error) {
      if (claimed) await this.db.prepare("DELETE FROM alerts WHERE id=?").bind(claim).run();
      throw error;
    }
  }

  private async notify(
    apns: Apns,
    alert: Alert,
    devices: Awaited<ReturnType<RelayNotifications["reachable"]>>,
    alerted: ReadonlySet<string>,
  ) {
    const needsUser =
      alert.preference === "notifyOnApproval" || alert.preference === "notifyOnInput";
    const group = await hash(alert.group);
    return Promise.all(
      devices.map(async (device) => {
        // Apple also accepts an update for a card that was swiped away, or that a phone which is
        // off never gets. This silent copy stays in the list either way.
        const quiet = alerted.has(device.id);
        const outcome = await apns.send({
          deviceId: device.id,
          token: device.token,
          sandbox: device.sandbox,
          kind: "push_notification",
          headers: {
            "apns-topic": device.bundleId,
            "apns-push-type": "alert",
            "apns-priority": "10",
            "apns-expiration": String(Math.floor(workerNow() / 1000) + PUSH_LIFETIME_SECONDS),
            "apns-collapse-id": group,
          },
          payload: JSON.stringify({
            aps: {
              alert: {
                title: clip(alert.title, MAX_TITLE_LENGTH),
                body: clip(alert.body, MAX_BODY_LENGTH),
              },
              ...(quiet ? {} : { sound: "default" }),
              "thread-id": group,
              // Lets the app's notification extension draw the icon and status dot.
              "mutable-content": 1,
              "interruption-level": quiet ? "passive" : needsUser ? "time-sensitive" : "active",
            },
            // Expo hands this key to the app as the notification's data.
            body: { ...alert.data, status: STATUS[alert.preference], icon: alert.icon },
          }),
        });
        if (outcome.dead)
          await this.db
            .prepare("UPDATE devices SET push_token=NULL WHERE id=? AND push_token=?")
            .bind(device.id, device.token)
            .run();
        return outcome;
      }),
    );
  }
}
