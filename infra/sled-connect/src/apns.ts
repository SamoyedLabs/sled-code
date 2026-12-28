import { importPKCS8, SignJWT } from "jose";
import type { RelayDeliveryKind, RelayDeliveryResult } from "@t3tools/contracts/relay";
import type { RelayBindings } from "./config.ts";
import { workerFetch, workerNow } from "./platform.ts";

const TOKEN_REUSE_SECONDS = 45 * 60;
const DEAD_TOKEN_REASONS = new Set(["BadDeviceToken", "DeviceTokenNotForTopic", "Unregistered"]);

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

export interface ApnsMessage {
  readonly deviceId: string;
  readonly token: string;
  readonly sandbox: boolean;
  readonly kind: RelayDeliveryKind;
  /** The `apns-*` headers that differ between a notification and a Live Activity. */
  readonly headers: Readonly<Record<string, string>>;
  readonly payload: string;
}

export interface ApnsOutcome {
  /** Worth sending again: Apple or the network failed, not the message. */
  readonly retry: boolean;
  /** Apple will never accept this token again. */
  readonly dead: boolean;
  readonly result: RelayDeliveryResult;
}

export class Apns {
  private readonly db: D1Database;
  private readonly configuration: ApnsConfiguration;
  private authorization: Promise<string> | undefined;
  constructor(db: D1Database, configuration: ApnsConfiguration) {
    this.db = db;
    this.configuration = configuration;
  }

  async send(message: ApnsMessage): Promise<ApnsOutcome> {
    const result = { deviceId: message.deviceId, kind: message.kind };
    this.authorization ??= this.providerToken();
    const authorization = `bearer ${await this.authorization}`;
    let response: Response;
    try {
      response = await workerFetch(
        `https://${message.sandbox ? "api.sandbox" : "api"}.push.apple.com/3/device/${encodeURIComponent(message.token)}`,
        {
          method: "POST",
          headers: { authorization, ...message.headers, "content-type": "application/json" },
          body: message.payload,
          signal: AbortSignal.timeout(8000),
        },
      );
    } catch {
      return {
        retry: true,
        dead: false,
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
    if (response.status === 403) await this.db.prepare("DELETE FROM apns_tokens").run();
    return {
      retry: response.status === 403 || response.status === 429 || response.status >= 500,
      dead: response.status === 410 || (reason !== null && DEAD_TOKEN_REASONS.has(reason)),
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
  private async providerToken(): Promise<string> {
    const { key: pem, keyId, teamId } = this.configuration;
    const now = Math.floor(workerNow() / 1000);
    const saved = await this.db
      .prepare("SELECT token FROM apns_tokens WHERE key_id=? AND issued_at > ?")
      .bind(keyId, now - TOKEN_REUSE_SECONDS)
      .first<{ token: string }>();
    if (saved) return saved.token;
    const key = await importPKCS8(pem.replaceAll("\\n", "\n"), "ES256");
    const token = await new SignJWT({ iss: teamId, iat: now })
      .setProtectedHeader({ alg: "ES256", kid: keyId })
      .sign(key);
    await this.db
      .prepare(
        "INSERT INTO apns_tokens(key_id,token,issued_at) VALUES (?,?,?) ON CONFLICT(key_id) DO UPDATE SET token=excluded.token,issued_at=excluded.issued_at",
      )
      .bind(keyId, token, now)
      .run();
    return token;
  }
}
