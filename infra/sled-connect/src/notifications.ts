import { importPKCS8, SignJWT } from "jose";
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
import { type RelayBindings, RelayError } from "./config.ts";
import { workerFetch, workerIsoDate, workerNow } from "./platform.ts";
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

const APNS_TOKEN_REUSE_SECONDS = 45 * 60;
const PUSH_LIFETIME_SECONDS = 24 * 60 * 60;
const ALERT_MEMORY_SECONDS = 30 * 24 * 60 * 60;
// Apple caps a payload at 4 KB, and a thread title has no length limit of its own.
const MAX_TITLE_LENGTH = 120;
const MAX_BODY_LENGTH = 400;
const DEAD_TOKEN_REASONS = new Set(["BadDeviceToken", "DeviceTokenNotForTopic", "Unregistered"]);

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

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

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

interface ApnsConfiguration {
  readonly key: string;
  readonly keyId: string;
  readonly teamId: string;
}

export function apnsConfiguration(env: RelayBindings): ApnsConfiguration | null {
  return env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID
    ? { key: env.APNS_KEY, keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID }
    : null;
}

export class RelayNotifications {
  private readonly relay: PersonalRelay;
  private readonly db: D1Database;
  constructor(relay: PersonalRelay) {
    this.relay = relay;
    this.db = relay.store.db;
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
    await this.db
      .prepare("DELETE FROM devices WHERE id=? AND user_id=?")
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
        liveActivities: { enabled: false },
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
    const alert = signed.state === null ? null : threadAlert(signed.state);
    if (alert === null) return { ok: true, deliveries: [] };
    return { ok: true, deliveries: await this.deliver(environment.user_id, alert) };
  }

  async publishBot(
    environment: EnvironmentRow,
    input: unknown,
  ): Promise<RelayBotAttentionResponse> {
    const { proof } = decodeBotAttention(input);
    const { notification, recipientUserId } = decodeBotAttentionProof(
      await this.verified(environment, proof, "t3-bot-attention+jwt"),
    );
    if (notification.target.environmentId !== environment.id)
      throw new RelayError(401, "invalid_attention_proof");
    if (recipientUserId !== environment.user_id) return { outcome: "recipient-revoked" };
    if (apnsConfiguration(this.relay.env) === null) return { outcome: "configuration-required" };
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
    await this.relay.store.consumeNonce(`publish:${claims.jti}`, Number(claims.exp));
    return claims;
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

  private async deliver(userId: string, alert: Alert): Promise<RelayDeliveryResult[]> {
    const apns = apnsConfiguration(this.relay.env);
    if (apns === null) return [];
    const devices = (await this.reachable(userId)).filter(
      (device) => device.preferences[alert.preference],
    );
    if (devices.length === 0) return [];
    const id = await hash(alert.id);
    const claimed = await this.db
      .prepare("INSERT OR IGNORE INTO alerts(id,sent_at) VALUES (?,?)")
      .bind(id, Math.floor(workerNow() / 1000))
      .run();
    if (claimed.meta.changes !== 1) return [];
    const needsUser =
      alert.preference === "notifyOnApproval" || alert.preference === "notifyOnInput";
    const group = await hash(alert.group);
    const payload = JSON.stringify({
      aps: {
        alert: {
          title: clip(alert.title, MAX_TITLE_LENGTH),
          body: clip(alert.body, MAX_BODY_LENGTH),
        },
        sound: "default",
        "thread-id": group,
        // Lets the app's notification extension draw the icon and status dot.
        "mutable-content": 1,
        "interruption-level": needsUser ? "time-sensitive" : "active",
      },
      // Expo hands this key to the app as the notification's data.
      body: { ...alert.data, status: STATUS[alert.preference], icon: alert.icon },
    });
    try {
      const authorization = `bearer ${await this.providerToken(apns)}`;
      const deliveries = await Promise.all(
        devices.map((device) => this.push(device, authorization, group, payload)),
      );
      // One phone that got it is enough: a retry would alert that phone again.
      const undelivered = deliveries.every(({ result }) => !result.ok);
      if (undelivered && deliveries.some(({ retry }) => retry))
        throw new RelayError(503, "push_unavailable");
      return deliveries.map(({ result }) => result);
    } catch (error) {
      await this.db.prepare("DELETE FROM alerts WHERE id=?").bind(id).run();
      throw error;
    }
  }

  private async push(
    device: Awaited<ReturnType<RelayNotifications["reachable"]>>[number],
    authorization: string,
    collapseId: string,
    payload: string,
  ): Promise<{ readonly retry: boolean; readonly result: RelayDeliveryResult }> {
    const result = { deviceId: device.id, kind: "push_notification" as const };
    let response: Response;
    try {
      response = await workerFetch(
        `https://${device.sandbox ? "api.sandbox" : "api"}.push.apple.com/3/device/${encodeURIComponent(device.token)}`,
        {
          method: "POST",
          headers: {
            authorization,
            "apns-topic": device.bundleId,
            "apns-push-type": "alert",
            "apns-priority": "10",
            "apns-expiration": String(Math.floor(workerNow() / 1000) + PUSH_LIFETIME_SECONDS),
            "apns-collapse-id": collapseId,
            "content-type": "application/json",
          },
          body: payload,
          signal: AbortSignal.timeout(8000),
        },
      );
    } catch {
      return {
        retry: true,
        result: { ...result, ok: false, apnsStatus: null, apnsReason: "transport", apnsId: null },
      };
    }
    const reply: unknown = response.ok ? null : await response.json().catch(() => null);
    const reason =
      typeof reply === "object" &&
      reply !== null &&
      "reason" in reply &&
      typeof reply.reason === "string"
        ? reply.reason
        : null;
    if (response.status === 410 || (reason !== null && DEAD_TOKEN_REASONS.has(reason))) {
      await this.db
        .prepare("UPDATE devices SET push_token=NULL WHERE id=? AND push_token=?")
        .bind(device.id, device.token)
        .run();
    }
    if (response.status === 403) await this.db.prepare("DELETE FROM apns_tokens").run();
    return {
      retry: response.status === 403 || response.status === 429 || response.status >= 500,
      result: {
        ...result,
        ok: response.ok,
        apnsStatus: response.status,
        apnsReason: reason,
        apnsId: response.headers.get("apns-id"),
      },
    };
  }

  /** Apple rejects a key that keeps minting new tokens, so Worker isolates share one through D1. */
  private async providerToken(apns: ApnsConfiguration): Promise<string> {
    const now = Math.floor(workerNow() / 1000);
    const saved = await this.db
      .prepare("SELECT token FROM apns_tokens WHERE key_id=? AND issued_at > ?")
      .bind(apns.keyId, now - APNS_TOKEN_REUSE_SECONDS)
      .first<{ token: string }>();
    if (saved) return saved.token;
    const key = await importPKCS8(apns.key.replaceAll("\\n", "\n"), "ES256");
    const token = await new SignJWT({ iss: apns.teamId, iat: now })
      .setProtectedHeader({ alg: "ES256", kid: apns.keyId })
      .sign(key);
    await this.db
      .prepare(
        "INSERT INTO apns_tokens(key_id,token,issued_at) VALUES (?,?,?) ON CONFLICT(key_id) DO UPDATE SET token=excluded.token,issued_at=excluded.issued_at",
      )
      .bind(apns.keyId, token, now)
      .run();
    return token;
  }
}
