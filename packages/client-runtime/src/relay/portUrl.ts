import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ManagedRelay from "./managedRelay.ts";
import type { ManagedRelaySession } from "./managedRelayState.ts";

export const RelayPortUrlVisibility = Schema.Literals(["private", "public"]);
export type RelayPortUrlVisibility = typeof RelayPortUrlVisibility.Type;

export const RelayPortUrlResponse = Schema.Struct({
  url: Schema.String,
  launchUrl: Schema.String,
  visibility: RelayPortUrlVisibility,
  port: Schema.Number,
  host: Schema.String,
});
export type RelayPortUrlResponse = typeof RelayPortUrlResponse.Type;

export class RelayPortUrlError extends Schema.TaggedError<RelayPortUrlError>()(
  "RelayPortUrlError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

export function parseLoopbackPortAndPath(
  rawUrl: string,
): { readonly port: number; readonly path: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1" && host !== "[::1]") {
      return null;
    }
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    const path = `${parsed.pathname || "/"}${parsed.search}${parsed.hash}`;
    return { port, path };
  } catch {
    return null;
  }
}

export const requestRelayPortUrl = Effect.fn("clientRuntime.relay.requestPortUrl")(
  function* (input: {
    readonly session: ManagedRelaySession | null;
    readonly environmentId: EnvironmentId;
    readonly port: number;
    readonly path?: string | undefined;
    readonly visibility?: RelayPortUrlVisibility | undefined;
  }) {
    if (input.session === null) {
      return yield* new RelayPortUrlError({
        message: "Sign in to Sled Connect to open an HTTPS port link.",
      });
    }
    const relay = yield* ManagedRelay.ManagedRelayClient;
    const clerkToken = yield* input.session.readClerkToken().pipe(
      Effect.mapError(
        (cause) =>
          new RelayPortUrlError({
            message: "Could not read your Sled Connect session token.",
            cause,
          }),
      ),
    );
    if (!clerkToken) {
      return yield* new RelayPortUrlError({
        message: "Sign in to Sled Connect to open an HTTPS port link.",
      });
    }

    const httpClient = yield* HttpClient.HttpClient.pipe(Effect.provide(FetchHttpClient.layer));
    const endpoint = `${relay.relayUrl}/v1/environments/${encodeURIComponent(input.environmentId)}/port-url`;
    const payload = {
      port: input.port,
      ...(input.path === undefined ? {} : { path: input.path }),
      ...(input.visibility === undefined ? {} : { visibility: input.visibility }),
    };

    const request = yield* HttpClientRequest.post(endpoint).pipe(
      HttpClientRequest.bearerToken(clerkToken),
      HttpClientRequest.bodyJson(payload),
      Effect.mapError(
        (cause) =>
          new RelayPortUrlError({
            message: "Could not encode the port URL request.",
            cause,
          }),
      ),
    );

    const response = yield* httpClient.execute(request).pipe(
      Effect.timeout("10 seconds"),
      Effect.mapError(
        (cause) =>
          new RelayPortUrlError({
            message: "Could not reach your Sled Connect relay.",
            cause,
          }),
      ),
    );

    if (response.status < 200 || response.status >= 300) {
      return yield* new RelayPortUrlError({
        message:
          response.status === 404
            ? "Your Sled Connect relay does not support HTTPS port links yet. Redeploy sled-connect."
            : `Relay refused the port link request (HTTP ${response.status}).`,
      });
    }

    return yield* HttpClientResponse.schemaBodyJson(RelayPortUrlResponse)(response).pipe(
      Effect.mapError(
        (cause) =>
          new RelayPortUrlError({
            message: "Received an invalid response from your Sled Connect relay.",
            cause,
          }),
      ),
    );
  },
);
