import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import { allowsPreviewTunnel } from "@t3tools/contracts/managedPolicy";
import { normalizeRelayIssuer, verifyRelayJwt } from "@t3tools/shared/relayJwt";
import * as Signature from "effect/crypto/Signature";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpMethod from "effect/http/HttpMethod";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { upstreamWebSocketConstructor } from "../device/DeviceHubProxy.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { requestUrl } from "../requestUrl.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  CLOUD_LINKED_USER_ID,
  CLOUD_MINT_PUBLIC_KEY,
  RELAY_ISSUER_SECRET,
  RELAY_URL_SECRET,
} from "./config.ts";

const PORT_PROXY_ROUTE_PREFIX = "/api/t3-connect/port-proxy";
const PORT_PROXY_PROOF_HEADER = "x-sled-port-proxy-proof";
const PORT_PROXY_PROOF_TYP = "sled-port-proxy+jwt";

const MAX_PROOF_LIFETIME_SECONDS = 120;
const MAX_CLOCK_SKEW_SECONDS = 60;

const PortProxyProofPayload = Schema.Struct({
  iss: Schema.String,
  aud: Schema.String,
  sub: Schema.String,
  jti: Schema.String,
  iat: Schema.Number,
  exp: Schema.Number,
  environmentId: Schema.String,
  port: Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(65535),
  ),
});

const DROPPED_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-extensions",
  "sec-websocket-protocol",
  "content-length",
  "accept-encoding",
  "cdn-loop",
  PORT_PROXY_PROOF_HEADER,
]);

const DROPPED_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
]);

const textDecoder = new TextDecoder();
const bytesToString = (bytes: Uint8Array) => textDecoder.decode(bytes);

export function parsePortProxyPath(
  pathname: string,
): { readonly port: number; readonly subPath: string } | null {
  if (!pathname.startsWith(`${PORT_PROXY_ROUTE_PREFIX}/`)) return null;
  const rest = pathname.slice(PORT_PROXY_ROUTE_PREFIX.length + 1);
  const slashIndex = rest.indexOf("/");
  const portSegment = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
  if (!/^[1-9]\d{0,4}$/u.test(portSegment)) return null;
  const port = Number(portSegment);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const subPath = slashIndex === -1 ? "/" : rest.slice(slashIndex) || "/";
  return { port, subPath };
}

const isWebSocketUpgrade = (request: HttpServerRequest.HttpServerRequest) =>
  request.headers.upgrade?.toLowerCase() === "websocket";

function buildForwardHeaders(request: HttpServerRequest.HttpServerRequest): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    const lower = name.toLowerCase();
    if (DROPPED_REQUEST_HEADERS.has(lower) || lower.startsWith("cf-") || value === undefined) {
      continue;
    }
    headers[name] = value;
  }
  return headers;
}

const pumpFrames =
  /* Continuous WebSocket frame pump; a per-frame span adds no diagnostic value. */
  Effect.fnUntraced(function* (source: Socket.Socket, sink: Socket.Writer) {
    const { pull } = yield* source.reader;
    while (true) {
      yield* sink.writeAll(yield* pull);
    }
  });

const verifyPortProxyProof = Effect.fn("cloud.portProxy.verifyProof")(function* (input: {
  readonly proofHeader: string | undefined;
  readonly port: number;
}) {
  if (!input.proofHeader) return false;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const signature = yield* Signature.Signature;
  const [mintKeyBytes, issuerBytes, relayUrlBytes, linkedUserBytes] = yield* Effect.all(
    [
      secrets.get(CLOUD_MINT_PUBLIC_KEY),
      secrets.get(RELAY_ISSUER_SECRET),
      secrets.get(RELAY_URL_SECRET),
      secrets.get(CLOUD_LINKED_USER_ID),
    ],
    { concurrency: 4 },
  ).pipe(
    Effect.orElseSucceed(
      () => [Option.none(), Option.none(), Option.none(), Option.none()] as const,
    ),
  );

  const issuerRaw = Option.orElse(issuerBytes, () => relayUrlBytes);
  if (Option.isNone(mintKeyBytes) || Option.isNone(issuerRaw) || Option.isNone(linkedUserBytes)) {
    return false;
  }

  const environmentId = yield* environment.getEnvironmentId;
  const linkedUserId = bytesToString(linkedUserBytes.value).trim();
  const issuer = normalizeRelayIssuer(bytesToString(issuerRaw.value));
  const nowSeconds = Math.floor((yield* DateTime.now).epochMilliseconds / 1_000);
  const verified = yield* verifyRelayJwt(PortProxyProofPayload, {
    publicKey: bytesToString(mintKeyBytes.value),
    token: input.proofHeader,
    typ: PORT_PROXY_PROOF_TYP,
    issuer,
    audience: `t3-env:${environmentId}`,
  }).pipe(Effect.provideService(Signature.Signature, signature), Effect.option);

  if (Option.isNone(verified)) return false;
  const claims = verified.value;
  if (
    claims.environmentId !== environmentId ||
    claims.sub !== linkedUserId ||
    claims.port !== input.port ||
    claims.exp <= nowSeconds ||
    claims.iat > nowSeconds + MAX_CLOCK_SKEW_SECONDS ||
    claims.exp - claims.iat > MAX_PROOF_LIFETIME_SECONDS
  ) {
    return false;
  }
  return true;
});

const proxyWebSocket = Effect.fn("cloud.portProxy.proxyWebSocket")(function* (
  request: HttpServerRequest.HttpServerRequest,
  upstreamUrl: string,
) {
  const transport = NodeHttpServerRequest.toIncomingMessage(request).socket;
  const protocols =
    request.headers["sec-websocket-protocol"]
      ?.split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0) ?? [];
  const wsHeaders: Record<string, string> = {};
  if (request.headers.cookie) wsHeaders.cookie = request.headers.cookie;
  if (request.headers.origin) wsHeaders.origin = request.headers.origin;
  if (request.headers["x-forwarded-host"]) {
    wsHeaders["x-forwarded-host"] = request.headers["x-forwarded-host"];
  }
  if (request.headers["x-forwarded-proto"]) {
    wsHeaders["x-forwarded-proto"] = request.headers["x-forwarded-proto"];
  }

  const upstream = yield* Socket.makeWebSocket(upstreamUrl, {
    openTimeout: "10 seconds",
    ...(protocols.length > 0 ? { protocols } : {}),
    ...(Object.keys(wsHeaders).length > 0 ? { headers: wsHeaders } : {}),
  }).pipe(Effect.provide(upstreamWebSocketConstructor));
  const client = yield* request.upgrade;

  yield* Effect.scoped(
    Effect.gen(function* () {
      const writeToClient = yield* client.writer;
      const writeToUpstream = yield* upstream.writer;
      return yield* Effect.raceFirst(
        pumpFrames(upstream, writeToClient),
        pumpFrames(client, writeToUpstream),
      );
    }),
  ).pipe(
    Effect.onInterrupt(() => Effect.sync(() => transport.destroy())),
    Effect.ignoreCause,
  );
  return HttpServerResponse.empty();
});

const proxyHttp = Effect.fn("cloud.portProxy.proxyHttp")(function* (
  request: HttpServerRequest.HttpServerRequest,
  upstreamUrl: string,
) {
  const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
  const method = request.method;
  if (!HttpMethod.isHttpMethod(method)) {
    return HttpServerResponse.text("Method Not Allowed", { status: 405 });
  }
  const hasBody = method !== "GET" && method !== "HEAD";
  const requestContentType = request.headers["content-type"];
  const upstreamRequest = HttpClientRequest.make(method)(upstreamUrl).pipe(
    HttpClientRequest.setHeaders(buildForwardHeaders(request)),
    hasBody
      ? HttpClientRequest.bodyStream(
          request.stream,
          requestContentType ? { contentType: requestContentType } : undefined,
        )
      : (self) => self,
  );
  const response = yield* httpClient
    .execute(upstreamRequest)
    .pipe(Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }));

  let responseHeaders = Headers.empty;
  for (const [name, value] of Object.entries(response.headers)) {
    const lower = name.toLowerCase();
    if (DROPPED_RESPONSE_HEADERS.has(lower) || value === undefined) continue;
    responseHeaders = Headers.set(responseHeaders, name, value);
  }
  const contentType = response.headers["content-type"];
  return HttpServerResponse.stream(response.stream, {
    status: response.status,
    headers: responseHeaders,
    ...(contentType ? { contentType } : {}),
  });
});

const handlePortProxy = Effect.fn("cloud.portProxy.handle")(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = requestUrl(request);
  if (Option.isNone(url)) {
    return HttpServerResponse.text("Bad Request", { status: 400 });
  }
  const parsed = parsePortProxyPath(url.value.pathname);
  if (parsed === null) {
    return HttpServerResponse.text("Not Found", { status: 404 });
  }

  const incoming = NodeHttpServerRequest.toIncomingMessage(request);
  if (incoming.socket.localPort === parsed.port) {
    return HttpServerResponse.text("Forbidden", { status: 403 });
  }

  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const settings = yield* serverSettings.getSettings;
  if (!allowsPreviewTunnel({ settings, managedPolicy: serverSettings.managedPolicy })) {
    return HttpServerResponse.text("Preview tunnel is disabled.", { status: 403 });
  }

  const authorized = yield* verifyPortProxyProof({
    proofHeader: request.headers[PORT_PROXY_PROOF_HEADER],
    port: parsed.port,
  });
  if (!authorized) {
    return HttpServerResponse.text("Unauthorized", { status: 401 });
  }

  const targetPath = `${parsed.subPath}${url.value.search}`;
  if (isWebSocketUpgrade(request)) {
    return yield* proxyWebSocket(request, `ws://127.0.0.1:${parsed.port}${targetPath}`).pipe(
      Effect.orElseSucceed(() =>
        HttpServerResponse.text("Could not connect to local port WebSocket.", { status: 502 }),
      ),
    );
  }

  return yield* proxyHttp(request, `http://127.0.0.1:${parsed.port}${targetPath}`).pipe(
    Effect.orElseSucceed(() =>
      HttpServerResponse.text("Could not connect to local port.", { status: 502 }),
    ),
  );
});

export const routeLayer = HttpRouter.use((router) =>
  router.add("*", `${PORT_PROXY_ROUTE_PREFIX}/*`, handlePortProxy()),
).pipe(Layer.provide(FetchHttpClient.layer));
