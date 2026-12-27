import * as Schema from "effect/Schema";
import { RelayError, type RelayBindings } from "./config.ts";
import { workerFetch } from "./platform.ts";

const decodeRequest = Schema.decodeUnknownSync(
  Schema.Struct({
    ttl: Schema.Int.check(Schema.isGreaterThanOrEqualTo(600), Schema.isLessThanOrEqualTo(3600)),
  }),
);

/** A login for Cloudflare's media relay that lasts `ttl` seconds. The key itself never leaves this Worker. */
export async function turnLogin(env: RelayBindings, input: unknown): Promise<unknown> {
  const { ttl } = decodeRequest(input);
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) throw new RelayError(404, "turn_not_configured");
  const response = await workerFetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ ttl }),
      signal: AbortSignal.timeout(8000),
      redirect: "manual",
    },
  );
  if (!response.ok) throw new RelayError(502, "cloudflare_request_failed");
  return response.json();
}
