import { errors as joseErrors } from "jose";
import * as Schema from "effect/Schema";
import { apnsConfiguration } from "./apns.ts";
import { RelayError, validateConfiguration, type RelayBindings } from "./config.ts";
import { RelayHooks } from "./hooks.ts";
import { RelayNotifications } from "./notifications.ts";
import { parsePortProxyHost, RelayPortProxy } from "./portProxy.ts";
import { PersonalRelay } from "./relay.ts";
import { workerUuid } from "./platform.ts";
import { bearer } from "./security.ts";
import { turnLogin } from "./turn.ts";

const json = (value: unknown) => Response.json(value, { headers: { "cache-control": "no-store" } });

async function dispatch(
  request: Request,
  env: RelayBindings,
  context: ExecutionContext,
): Promise<Response> {
  validateConfiguration(env);
  const relay = new PersonalRelay(env);
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/health") return json({ ok: true });
  if (request.method === "GET" && path === "/.well-known/sled-connect")
    return json({
      protocolVersion: 1,
      name: "Sled Connect",
      relayUrl: relay.issuer,
      clerkIssuer: env.CLERK_ISSUER,
      notifications: apnsConfiguration(env) !== null,
      portProxy: true,
    });
  if (request.method === "POST" && path === "/v1/client/dpop-token")
    return json(await relay.exchange(request));
  const turn = path.match(/^\/v1\/environments\/([^/]+)\/turn$/u);
  if (turn?.[1] && request.method === "POST") {
    await relay.environmentAuthorization(request, decodeURIComponent(turn[1]));
    return json(await turnLogin(env, await request.json()));
  }
  const hooks = path.match(/^\/v1\/hooks\/([a-f0-9]{16})\/([^/]+)\/([^/]+)$/u);
  if (
    hooks &&
    hooks[1] &&
    hooks[2] &&
    hooks[3] &&
    ["GET", "POST", "PUT", "PATCH"].includes(request.method)
  ) {
    return new RelayHooks(relay).forward(
      request,
      hooks[1],
      decodeURIComponent(hooks[2]),
      decodeURIComponent(hooks[3]),
    );
  }
  const notifications = new RelayNotifications(relay, (work) => context.waitUntil(work));
  const server = path.match(
    /^\/v1\/environments\/([^/]+)\/(tunnel(?:\/recovery)?|link-preferences|hooks\/wake|bot-attention|threads\/([^/]+)\/agent-activity)$/u,
  );
  if (server?.[1] && server[2] && request.method === "POST") {
    const id = decodeURIComponent(server[1]);
    if (server[2] === "tunnel" || server[2] === "tunnel/recovery")
      return json(await relay.recover(request, id, server[2] === "tunnel/recovery"));
    const environment = await relay.environmentAuthorization(request, id);
    if (server[2] === "link-preferences") {
      const input: unknown = await request.json();
      if (
        typeof input !== "object" ||
        input === null ||
        !("holdWebhooksWhileOffline" in input) ||
        typeof input.holdWebhooksWhileOffline !== "boolean"
      )
        throw new RelayError(400, "invalid_preferences");
      await env.DB.prepare("UPDATE environments SET hold_offline=? WHERE id=?")
        .bind(input.holdWebhooksWhileOffline ? 1 : 0, id)
        .run();
      return json({ holdWebhooksWhileOffline: input.holdWebhooksWhileOffline });
    }
    if (server[2] === "hooks/wake") {
      context.waitUntil(new RelayHooks(relay).drain(id));
      return json({ pending: true });
    }
    if (server[2] === "bot-attention")
      return json(await notifications.publishBot(environment, await request.json()));
    return json(
      await notifications.publishThread(
        environment,
        decodeURIComponent(server[3] ?? ""),
        await request.json(),
      ),
    );
  }
  if (path.startsWith("/v1/mobile/")) {
    const { userId } = await relay.authorizeConnection(request, "mobile:registration");
    if (request.method === "POST" && path === "/v1/mobile/devices")
      return json(await notifications.register(userId, await request.json()));
    const device = path.match(/^\/v1\/mobile\/devices\/([^/]+)$/u);
    if (device?.[1] && request.method === "DELETE")
      return json(await notifications.unregister(userId, decodeURIComponent(device[1])));
    if (request.method === "GET" && path === "/v1/mobile/agent-activity")
      return json({ aggregate: null, card: await notifications.cards.card(userId) });
    if (request.method === "POST" && path === "/v1/mobile/live-activities") {
      const outcome = await notifications.cards.register(userId, await request.json());
      if (outcome === "registered") return json({ ok: true });
      if (outcome === "missing-device")
        // Typed, so the app knows to register the phone first and try again.
        return Response.json(
          {
            _tag: "RelayMobileDeviceNotRegisteredError",
            code: "mobile_device_not_registered",
            traceId: workerUuid(),
          },
          { status: 404 },
        );
    }
    throw new RelayError(404, "not_found");
  }
  const portProxy = new RelayPortProxy(relay);
  const hostPortUrl = path.match(/^\/v1\/environments\/([^/]+)\/host-port-url$/u);
  if (hostPortUrl?.[1] && request.method === "POST") {
    const id = decodeURIComponent(hostPortUrl[1]);
    await relay.environmentAuthorization(request, id);
    return json(await portProxy.mintPortUrl(env.OWNER_USER_ID, id, await request.json()));
  }
  const clientPortUrl = path.match(
    /^\/v1\/environments\/([^/]+)\/(port-url|exposed-ports(?:\/(\d+))?)$/u,
  );
  if (clientPortUrl?.[1] && clientPortUrl[2]) {
    const id = decodeURIComponent(clientPortUrl[1]);
    const authHeader = request.headers.get("authorization") ?? "";
    const userId = authHeader.startsWith("DPoP ")
      ? (await relay.authorizeConnection(request, "environment:connect")).userId
      : await relay.security.user(bearer(request));
    if (clientPortUrl[2] === "port-url" && request.method === "POST") {
      return json(await portProxy.mintPortUrl(userId, id, await request.json()));
    }
    if (clientPortUrl[2] === "exposed-ports" && request.method === "GET") {
      return json(await portProxy.listExposedPorts(userId, id));
    }
    if (clientPortUrl[3] && request.method === "DELETE") {
      return json(await portProxy.unexposePort(userId, id, Number(clientPortUrl[3])));
    }
  }
  const connection = path.match(/^\/v1\/environments\/([^/]+)\/(connect|status)$/u);
  if (connection?.[1] && request.method === "POST")
    return json(
      await relay.connect(request, decodeURIComponent(connection[1]), connection[2] === "status"),
    );
  const userId = await relay.security.user(bearer(request));
  if (request.method === "GET") {
    if (path === "/v1/environments") return json(await relay.list(userId));
    if (["/v1/client/devices", "/v2/client/devices"].includes(path))
      return json(await notifications.list(userId));
    if (path === "/v1/client/t3chat-link")
      return json({ available: false, link: null, maxTunnelsOverride: 1000 });
  }
  if (request.method === "POST") {
    if (path === "/v1/client/environment-link-challenges")
      return json(await relay.challenge(userId, await request.json()));
    if (path === "/v1/client/environment-links")
      return json(await relay.link(userId, await request.json()));
  }
  const unlink = path.match(/^\/v1\/client\/environment-links\/([^/]+)(\/tunnel)?$/u);
  if (unlink?.[1] && request.method === "DELETE") {
    const id = decodeURIComponent(unlink[1]);
    const removed = await relay.remove(userId, id, Boolean(unlink[2]));
    if (!unlink[2]) context.waitUntil(notifications.cards.forgetEnvironment(userId, id));
    return json(removed);
  }
  throw new RelayError(404, "not_found");
}

export default {
  async fetch(request: Request, env: RelayBindings, context: ExecutionContext): Promise<Response> {
    const requestHost = new URL(request.url).hostname.toLowerCase();
    const portTarget = env.TUNNEL_DOMAIN
      ? parsePortProxyHost(requestHost, env.TUNNEL_DOMAIN)
      : null;
    if (portTarget !== null) {
      try {
        validateConfiguration(env);
        return await new RelayPortProxy(new PersonalRelay(env)).handleHostRequest(
          request,
          portTarget,
        );
      } catch (error) {
        const known = error instanceof RelayError;
        const invalidToken = error instanceof joseErrors.JOSEError;
        const status = known ? error.status : invalidToken ? 401 : 500;
        return Response.json(
          { error: known ? error.reason : invalidToken ? "invalid_token" : "request_failed" },
          { status, headers: { "cache-control": "no-store" } },
        );
      }
    }
    const relayHost = env.RELAY_URL ? new URL(env.RELAY_URL).hostname.toLowerCase() : "";
    // Cloudflare Worker routes only support leading wildcards (*.domain/*), so pass other
    // subdomains (such as sled-<suffix>.domain tunnels) straight through to their origin.
    if (
      relayHost &&
      requestHost !== relayHost &&
      !requestHost.endsWith(".workers.dev") &&
      requestHost !== "localhost" &&
      requestHost !== "127.0.0.1"
    ) {
      // oxlint-disable-next-line effecttsgo/global-fetch -- Cloudflare Worker passthrough for non-relay subdomains on the wildcard route.
      return fetch(request);
    }
    const origin = request.headers.get("origin");
    const allowed = env.ALLOWED_ORIGINS?.split(",").map((item) => item.trim()) ?? [];
    if (origin && !allowed.includes(origin))
      return Response.json({ error: "origin_not_allowed" }, { status: 403 });
    let response: Response;
    if (request.method === "OPTIONS") response = new Response(null, { status: 204 });
    else {
      try {
        response = await dispatch(request, env, context);
      } catch (error) {
        const invalidInput =
          Schema.isSchemaError(error) || error instanceof SyntaxError || error instanceof URIError;
        if (
          !(error instanceof RelayError) &&
          !(error instanceof joseErrors.JOSEError) &&
          !invalidInput
        ) {
          // oxlint-disable-next-line effecttsgo/global-console -- Worker entry-point diagnostics omit payloads and exception messages.
          console.error({
            event: "sled_connect_request_failed",
            name: error instanceof Error ? error.name : "unknown",
            frames: error instanceof Error ? error.stack?.split("\n").slice(1, 5) : [],
          });
        }
        const known = error instanceof RelayError;
        const invalidToken = error instanceof joseErrors.JOSEError;
        const status = known ? error.status : invalidToken ? 401 : invalidInput ? 400 : 500;
        response = Response.json(
          {
            error: known
              ? error.reason
              : invalidToken
                ? "invalid_token"
                : invalidInput
                  ? "invalid_request"
                  : "request_failed",
          },
          { status },
        );
      }
    }
    const headers = new Headers(response.headers);
    headers.set("cache-control", "no-store");
    // Unapproved browser origins were already rejected above with 403. Originless requests
    // include Electron custom-scheme (`t3code://app`) preflights where Chromium strips `Origin`.
    headers.set("access-control-allow-origin", origin ?? "*");
    headers.set("vary", "origin");
    headers.set("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    headers.set(
      "access-control-allow-headers",
      "authorization,b3,traceparent,tracestate,content-type,dpop",
    );
    headers.set("access-control-expose-headers", "traceparent,www-authenticate");
    headers.set("access-control-max-age", "86400");
    return new Response(response.body, { status: response.status, headers });
  },
  async scheduled(event: ScheduledEvent, env: RelayBindings): Promise<void> {
    validateConfiguration(env);
    const relay = new PersonalRelay(env);
    const notifications = new RelayNotifications(relay);
    await notifications.cards.checkHosts((hostname) => relay.tunnels.reaches(hostname));
    await notifications.cards.endUnpopulated();
    // One job does both, because Cloudflare's free plan allows an account only five.
    if (Math.floor(event.scheduledTime / 60_000) % 5 !== 0) return;
    await new RelayHooks(relay).drain();
    await notifications.forgetOldAlerts();
    await notifications.cards.endIdle();
  },
};
