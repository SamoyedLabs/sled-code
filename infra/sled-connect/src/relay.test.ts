import { workerIsoDate, workerNow, workerUuid } from "./platform.ts";
// oxlint-disable effecttsgo/node-builtin-import -- SQLite is the real persistence boundary for the D1 adapter tests.
import * as NodeSqlite from "node:sqlite";
import * as NodeFS from "node:fs";
import {
  calculateJwkThumbprint,
  exportJWK,
  exportPKCS8,
  exportSPKI,
  generateKeyPair,
  SignJWT,
} from "jose";
import { describe, expect, it, vi } from "vite-plus/test";
import { PersonalRelay } from "./relay.ts";
import { RelayNotifications } from "./notifications.ts";
import { RelayStore } from "./store.ts";
import { RelayHooks } from "./hooks.ts";
import { type RelayBindings } from "./config.ts";
import { validateOrigin } from "./tunnels.ts";
import worker from "./worker.ts";

function sqliteD1() {
  const sqlite = new NodeSqlite.DatabaseSync(":memory:");
  for (const migration of [
    "0001_connect.sql",
    "0002_notifications.sql",
    "0005_live_activities.sql",
    "0006_port_proxy.sql",
  ])
    sqlite.exec(
      NodeFS.readFileSync(new URL(`../migrations/${migration}`, import.meta.url), "utf8"),
    );
  const prepare = (sql: string) => {
    let bindings: Array<string | number | null | Uint8Array> = [];
    const statement = {
      bind: (...values: Array<string | number | null | ArrayBuffer>) => {
        bindings = values.map((value) =>
          value instanceof ArrayBuffer ? new Uint8Array(value) : value,
        );
        return statement;
      },
      first: async () => sqlite.prepare(sql).get(...bindings) ?? null,
      all: async () => ({ success: true, results: sqlite.prepare(sql).all(...bindings) }),
      run: async () => ({
        success: true,
        results: [],
        meta: { changes: Number(sqlite.prepare(sql).run(...bindings).changes) },
      }),
    };
    return statement;
  };
  // This boundary exposes the subset of D1 used by the relay over real SQLite.
  const db = {
    prepare,
    batch: async (statements: ReturnType<typeof prepare>[]) => {
      sqlite.exec("BEGIN");
      try {
        const results = await Promise.all(statements.map((statement) => statement.run()));
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  return { db, [Symbol.dispose]: () => sqlite.close() };
}

async function fixture(db: D1Database) {
  const mint = await generateKeyPair("EdDSA", { extractable: true });
  const environment = await generateKeyPair("EdDSA", { extractable: true });
  const clerk = await generateKeyPair("RS256", { extractable: true });
  const env: RelayBindings = {
    DB: db,
    RELAY_URL: "https://relay.example.test",
    CLERK_ISSUER: `https://clerk-${workerUuid()}.example.test`,
    CLERK_AUDIENCE: "sled-connect",
    CLERK_CLI_CLIENT_ID: "sled-cli",
    OWNER_USER_ID: "user_owner",
    TUNNEL_DOMAIN: "example.test",
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    CLOUDFLARE_ZONE_ID: "b".repeat(32),
    CLOUDFLARE_API_TOKEN: "test-boundary-token",
    ALLOWED_ORIGINS: "https://app.example.test",
    MINT_PRIVATE_KEY: await exportPKCS8(mint.privateKey),
    MINT_PUBLIC_KEY: await exportSPKI(mint.publicKey),
  };
  const relay = new PersonalRelay(env);
  const capabilities = {
    notificationsEnabled: false,
    liveActivitiesEnabled: false,
    managedTunnelsEnabled: true,
  };
  const publicKey = await exportSPKI(environment.publicKey);
  const now = Math.floor(workerNow() / 1000);
  const makeLink = async (host = "127.0.0.1") => {
    const { challenge } = await relay.challenge(env.OWNER_USER_ID, capabilities);
    const proof = await new SignJWT({
      iss: "t3-env:env-test",
      aud: env.RELAY_URL,
      sub: "env-test",
      jti: workerUuid(),
      iat: now,
      exp: now + 120,
      challenge,
      environmentId: "env-test",
      environmentPublicKey: publicKey,
      descriptor: {
        environmentId: "env-test",
        label: "Test",
        platform: { os: "darwin", arch: "arm64" },
        serverVersion: "test",
        capabilities: { repositoryIdentity: true },
      },
      endpoint: {
        httpBaseUrl: "http://127.0.0.1:3773",
        wsBaseUrl: "ws://127.0.0.1:3773",
        providerKind: "manual",
      },
      origin: { localHttpHost: host, localHttpPort: 3773 },
      scopes: ["managed_tunnels"],
    })
      .setProtectedHeader({ alg: "EdDSA", typ: "t3-env-link+jwt" })
      .sign(environment.privateKey);
    return { ...capabilities, proof };
  };
  const userToken = (sub = env.OWNER_USER_ID, audience = env.CLERK_AUDIENCE) =>
    new SignJWT({ sub, aud: audience, iss: env.CLERK_ISSUER, iat: now, exp: now + 60 })
      .setProtectedHeader({ alg: "RS256", kid: "test-key", typ: "JWT" })
      .sign(clerk.privateKey);
  const cliToken = (clientId = env.CLERK_CLI_CLIENT_ID, audience?: string) =>
    new SignJWT({
      sub: env.OWNER_USER_ID,
      client_id: clientId,
      ...(audience ? { aud: audience } : {}),
      iss: env.CLERK_ISSUER,
      iat: now,
      exp: now + 60,
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key", typ: "at+jwt" })
      .sign(clerk.privateKey);
  const jwk = { ...(await exportJWK(clerk.publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
  return { env, relay, makeLink, userToken, cliToken, jwk, environment };
}

function cloudflareFetch(jwk: object) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/.well-known/jwks.json")) return Response.json({ keys: [jwk] });
    if (init?.method === "DELETE" && url.includes("dns_records/"))
      return Response.json({ success: false }, { status: 404 });
    if (!url.startsWith("https://api.cloudflare.com/"))
      throw new Error("Unexpected external request");
    let result: unknown = {};
    if (url.includes("?name=") && url.includes("cfd_tunnel")) result = [];
    else if (url.endsWith("cfd_tunnel") && init?.method === "POST") {
      result = { id: "tunnel-test", name: JSON.parse(String(init.body)).name };
    } else if (url.endsWith("/token")) result = "connector-token";
    else if (url.includes("dns_records?")) result = [];
    else if (url.endsWith("dns_records")) result = { id: "dns-test" };
    return Response.json({ success: true, result });
  });
}

describe("personal relay authorization and lifecycle", () => {
  it("verifies the owner using public Clerk keys and rejects other users and audiences", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    using _fetch = cloudflareFetch(f.jwk);
    await expect(f.relay.security.user(await f.userToken())).resolves.toBe("user_owner");
    await expect(f.relay.security.user(await f.cliToken())).resolves.toBe("user_owner");
    await expect(f.relay.security.user(await f.cliToken("other-client"))).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      f.relay.security.user(await f.cliToken("sled-cli", "other-service")),
    ).rejects.toMatchObject({ status: 403 });
    await expect(f.relay.security.user(await f.userToken("user_other"))).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      f.relay.security.user(await f.userToken("user_owner", "other-service")),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("links a signed host to a managed tunnel and prevents challenge replay", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    using _fetch = cloudflareFetch(f.jwk);
    const input = await f.makeLink();
    const linked = await f.relay.link("user_owner", input);
    expect(linked.endpointRuntime.tunnelId).toBe("tunnel-test");
    expect(linked.endpoint.httpBaseUrl).toMatch(/^https:\/\/sled-[a-f0-9]{16}\.example\.test$/u);
    expect((await f.relay.list("user_owner")).environments).toHaveLength(1);
    expect((await f.relay.list("user_other")).environments).toHaveLength(0);
    await expect(f.relay.link("user_owner", input)).rejects.toMatchObject({
      reason: "proof_replayed",
    });
    await expect(
      f.relay.environmentAuthorization(
        new Request("https://relay.example.test", {
          headers: { authorization: `Bearer ${linked.environmentCredential}` },
        }),
        "env-test",
      ),
    ).resolves.toMatchObject({ id: "env-test" });
    await f.relay.remove("user_owner", "env-test", false);
    expect((await f.relay.list("user_owner")).environments).toHaveLength(0);
    await expect(
      f.relay.environmentAuthorization(
        new Request("https://relay.example.test", {
          headers: { authorization: `Bearer ${linked.environmentCredential}` },
        }),
        "env-test",
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(f.relay.remove("user_owner", "env-test", false)).resolves.toEqual({ ok: true });
    const expiryWithinClockSkew = Math.floor(workerNow() / 1000) - 1;
    await f.relay.store.consumeNonce("recent-proof", expiryWithinClockSkew);
    await expect(
      f.relay.store.consumeNonce("recent-proof", expiryWithinClockSkew),
    ).rejects.toMatchObject({ reason: "proof_replayed" });
  });

  it("gives linked computers short relay logins, never the TURN key", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    using fetchMock = cloudflareFetch(f.jwk);
    const { environmentCredential } = await f.relay.link("user_owner", await f.makeLink());
    const env = { ...f.env, TURN_KEY_ID: "turn-key", TURN_KEY_API_TOKEN: "turn-key-token" };
    const login = { iceServers: [{ urls: ["turn:turn.example.test"], username: "u" }] };
    const ask = (bindings: RelayBindings, credential: string, ttl = 3600) =>
      worker.fetch(
        new Request("https://relay.example.test/v1/environments/env-test/turn", {
          method: "POST",
          headers: { authorization: `Bearer ${credential}` },
          body: JSON.stringify({ ttl }),
        }),
        bindings,
        { waitUntil() {} } as unknown as ExecutionContext,
      );
    fetchMock.mockClear().mockImplementation(async () => Response.json(login, { status: 201 }));
    expect((await ask(env, "someone-else")).status).toBe(401);
    expect((await ask(env, environmentCredential, 86_400)).status).toBe(400);
    expect((await ask(f.env, environmentCredential)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await (await ask(env, environmentCredential)).json()).toEqual(login);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "https://rtc.live.cloudflare.com/v1/turn/keys/turn-key/credentials/generate-ice-servers",
      expect.objectContaining({ body: '{"ttl":3600}' }),
    );
    await f.relay.remove("user_owner", "env-test", false).catch(() => undefined);
    expect((await ask(env, environmentCredential)).status).toBe(403);
  });

  it("rejects non-loopback origins before making Cloudflare requests", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    using fetchMock = cloudflareFetch(f.jwk);
    await expect(
      f.relay.link("user_owner", await f.makeLink("169.254.169.254")),
    ).rejects.toMatchObject({ reason: "origin_not_allowed" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(() => validateOrigin({ localHttpHost: "127.0.0.1", localHttpPort: 0 })).toThrow();
  });

  it("does not allow a simultaneous mutation to enter an environment lease", async () => {
    using sql = sqliteD1();
    const store = new RelayStore(sql.db);
    await store.withLease("env-test", async () => {
      await expect(store.withLease("env-test", async () => true)).rejects.toMatchObject({
        reason: "environment_busy",
      });
    });
    await expect(store.withLease("env-test", async () => "released")).resolves.toBe("released");
  });

  it("binds connection tokens to their DPoP key and rejects replay", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    const key = await generateKeyPair("ES256", { extractable: true });
    const jwk = await exportJWK(key.publicKey);
    const thumbprint = await calculateJwkThumbprint(jwk);
    const token = await f.relay.security.sign("t3-relay-dpop-access+jwt", {
      ...f.relay.security.claims("user_owner", 1800),
      cnf: { jkt: thumbprint },
      scope: "environment:connect",
      client_id: "t3-web",
    });
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
    );
    const proof = await new SignJWT({
      htm: "POST",
      htu: "https://relay.example.test/v1/environments/env-test/connect",
      jti: "dpop-test",
      iat: Math.floor(workerNow() / 1000),
      ath: Buffer.from(digest).toString("base64url"),
    })
      .setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk })
      .sign(key.privateKey);
    const make = () =>
      new Request("https://relay.example.test/v1/environments/env-test/connect", {
        method: "POST",
        headers: { authorization: `DPoP ${token}`, dpop: proof },
      });
    await expect(f.relay.authorizeConnection(make(), "environment:connect")).resolves.toEqual({
      userId: "user_owner",
      thumbprint,
    });
    await expect(f.relay.authorizeConnection(make(), "environment:connect")).rejects.toMatchObject({
      reason: "proof_replayed",
    });
  });

  it("queues offline hooks and signs their delivery without trusting caller relay headers", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    using _cloudflare = cloudflareFetch(f.jwk);
    await f.relay.link("user_owner", await f.makeLink());
    await sql.db
      .prepare("UPDATE environments SET hold_offline=1 WHERE id=?")
      .bind("env-test")
      .run();
    const row = await f.relay.store.environment("env-test", "user_owner");
    using delivery = vi
      .spyOn(globalThis, "fetch")
      .mockClear()
      .mockResolvedValueOnce(new Response("offline", { status: 503 }))
      .mockResolvedValueOnce(new Response("accepted"));
    const hooks = new RelayHooks(f.relay);
    const response = await hooks.forward(
      new Request("https://relay.example.test/v1/hooks/key/hook/secret?q=1", {
        method: "POST",
        body: "payload",
        headers: {
          "x-t3-relay-delivery-id": "forged",
          "x-t3-relay-delivery": "forged",
          "x-forwarded-for": "forged",
        },
      }),
      row.tunnel_name.slice(-16),
      "hook",
      "secret",
    );
    expect(response.status).toBe(202);
    expect(await sql.db.prepare("SELECT count(*) AS total FROM held_hooks").first()).toMatchObject({
      total: 1,
    });
    await hooks.drain("env-test");
    expect(await sql.db.prepare("SELECT count(*) AS total FROM held_hooks").first()).toMatchObject({
      total: 0,
    });
    const [url, init] = delivery.mock.calls[1]!;
    expect(url).toBe(`https://${row.hostname}/api/hooks/hook/secret?q=1`);
    const headers = new Headers(init?.headers);
    expect(headers.has("x-forwarded-for")).toBe(false);
    expect(headers.get("x-t3-relay-delivery-id")).not.toBe("forged");
    await expect(
      f.relay.security.verify(
        headers.get("x-t3-relay-delivery")!,
        "t3-relay-hook-delivery+jwt",
        f.env.MINT_PUBLIC_KEY,
        f.env.RELAY_URL,
        "t3-env:env-test",
      ),
    ).resolves.toMatchObject({ hookId: "hook", deliveryId: headers.get("x-t3-relay-delivery-id") });
    await expect(
      hooks.forward(
        new Request("https://relay.example.test", {
          method: "POST",
          headers: { "content-length": "1048577" },
        }),
        row.tunnel_name.slice(-16),
        "hook",
        "secret",
      ),
    ).rejects.toMatchObject({ status: 413 });
  });

  it("denies unapproved browser origins before reading credentials", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    const context = { waitUntil() {} } as unknown as ExecutionContext;
    const response = await worker.fetch(
      new Request("https://relay.example.test/v1/environments", {
        headers: { origin: "https://attacker.example.test" },
      }),
      f.env,
      context,
    );
    expect(response.status).toBe(403);
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    using _fetch = cloudflareFetch(f.jwk);
    const malformed = await worker.fetch(
      new Request("https://relay.example.test/v1/client/environment-link-challenges", {
        method: "POST",
        headers: {
          authorization: `Bearer ${await f.userToken()}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ managedTunnelsEnabled: "yes" }),
      }),
      f.env,
      context,
    );
    expect(malformed.status).toBe(400);
  });

  it("allows tracing headers and originless Electron preflights while keeping origin checks", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    const desktopEnv = { ...f.env, ALLOWED_ORIGINS: `${f.env.ALLOWED_ORIGINS},t3code://app` };
    const context = { waitUntil() {} } as unknown as ExecutionContext;

    const desktopPreflight = await worker.fetch(
      new Request("https://relay.example.test/v1/environments", {
        method: "OPTIONS",
        headers: {
          origin: "t3code://app",
          "access-control-request-method": "GET",
          "access-control-request-headers": "authorization,b3,traceparent",
        },
      }),
      desktopEnv,
      context,
    );
    expect(desktopPreflight.status).toBe(204);
    expect(desktopPreflight.headers.get("access-control-allow-origin")).toBe("t3code://app");
    expect(desktopPreflight.headers.get("vary")).toBe("origin");
    const allowedHeaders = new Set(
      (desktopPreflight.headers.get("access-control-allow-headers") ?? "")
        .split(",")
        .map((h) => h.trim().toLowerCase()),
    );
    for (const required of [
      "authorization",
      "b3",
      "traceparent",
      "tracestate",
      "content-type",
      "dpop",
    ]) {
      expect(allowedHeaders.has(required)).toBe(true);
    }
    expect(desktopPreflight.headers.get("access-control-expose-headers")).toBe(
      "traceparent,www-authenticate",
    );

    const originlessPreflight = await worker.fetch(
      new Request("https://relay.example.test/v1/environments", {
        method: "OPTIONS",
        headers: {
          "access-control-request-method": "GET",
          "access-control-request-headers": "authorization,b3,traceparent",
        },
      }),
      f.env,
      context,
    );
    expect(originlessPreflight.status).toBe(204);
    expect(originlessPreflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(originlessPreflight.headers.get("vary")).toBe("origin");

    using _fetch = cloudflareFetch(f.jwk);
    const originlessList = await worker.fetch(
      new Request("https://relay.example.test/v1/environments", {
        headers: { authorization: `Bearer ${await f.userToken()}` },
      }),
      f.env,
      context,
    );
    expect(originlessList.status).toBe(200);
    expect(originlessList.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("phone notifications", () => {
  const thread = {
    environmentId: "env-test",
    threadId: "thread-1",
    projectId: "project-1",
    projectTitle: "Storefront",
    threadTitle: "Fix checkout",
    modelTitle: "Model",
    headline: "Waiting for input",
    phase: "waiting_for_input",
    alertId: "request-1",
    detail: "Which database? (Postgres / SQLite)",
    updatedAt: "2026-12-24T12:00:00.000Z",
    deepLink: "/threads/env-test/thread-1",
  };
  const device = {
    deviceId: "phone",
    label: "iPhone",
    platform: "ios",
    iosMajorVersion: 26,
    bundleId: "com.example.sled",
    apsEnvironment: "production",
    pushToken: "token-1",
    preferences: {
      liveActivitiesEnabled: false,
      notificationsEnabled: true,
      notifyOnApproval: true,
      notifyOnInput: true,
      notifyOnCompletion: false,
      notifyOnFailure: true,
    },
  };

  async function phone(db: D1Database) {
    const f = await fixture(db);
    {
      using _cloudflare = cloudflareFetch(f.jwk);
      await f.relay.link("user_owner", await f.makeLink());
    }
    const { privateKey } = await generateKeyPair("ES256", { extractable: true });
    Object.assign(f.env, {
      APNS_KEY: await exportPKCS8(privateKey),
      APNS_KEY_ID: "ABCDE12345",
      APNS_TEAM_ID: "TEAM123456",
    });
    const later: Promise<unknown>[] = [];
    const notifications = new RelayNotifications(f.relay, (work) => later.push(work));
    await notifications.register("user_owner", device);
    const environment = await f.relay.store.environment("env-test", "user_owner");
    let lastSignedAt = 0;
    const publish = async (
      state: object | null,
      threadId = "thread-1",
      environmentLabel?: string,
      /** Null for a host from before updates said when they were signed. */
      signedAt: number | null = Math.max(workerNow(), lastSignedAt + 1),
    ) => {
      lastSignedAt = Math.max(lastSignedAt, signedAt ?? 0);
      const now = Math.floor(workerNow() / 1000);
      const proof = await new SignJWT({
        iss: "t3-env:env-test",
        aud: f.env.RELAY_URL,
        sub: "env-test",
        jti: workerUuid(),
        iat: now,
        exp: now + 120,
        environmentId: "env-test",
        threadId,
        environmentLabel,
        ...(signedAt === null ? {} : { signedAt }),
        state,
      })
        .setProtectedHeader({ alg: "EdDSA", typ: "t3-env-activity+jwt" })
        .sign(f.environment.privateKey);
      return notifications.publishThread(environment, threadId, { proof, state });
    };
    return { publish, notifications, later };
  }
  const apple = (respond = () => new Response(null, { status: 200 })) =>
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => respond());
  const payload = (call: Parameters<typeof fetch>) => JSON.parse(String(call[1]?.body));

  it("sends the agent's question once, then the next one from the same thread", async () => {
    using sql = sqliteD1();
    const { publish } = await phone(sql.db);
    using sent = apple();
    await publish(thread);
    await publish({ ...thread, threadTitle: "Renamed", updatedAt: "2026-12-24T12:05:00.000Z" });
    expect(sent).toHaveBeenCalledTimes(1);
    const [url, init] = sent.mock.calls[0]!;
    expect(url).toBe("https://api.push.apple.com/3/device/token-1");
    expect(new Headers(init?.headers).get("apns-topic")).toBe("com.example.sled");
    expect(payload(sent.mock.calls[0]!)).toMatchObject({
      aps: {
        alert: {
          title: "Fix checkout",
          body: "Which database? (Postgres / SQLite)",
        },
        "interruption-level": "time-sensitive",
        "mutable-content": 1,
      },
      body: {
        deepLink: "/threads/env-test/thread-1",
        projectId: "project-1",
        status: "input",
        icon: { text: "ST" },
      },
    });

    await publish({ ...thread, alertId: "request-2", detail: "Ship it?" });
    expect(payload(sent.mock.calls[1]!).aps.alert.body).toBe("Ship it?");
    const collapse = sent.mock.calls.map(([, sentInit]) =>
      new Headers(sentInit?.headers).get("apns-collapse-id"),
    );
    expect(collapse[1]).toBe(collapse[0]);
  });

  it("keeps finished turns quiet when the phone only wants to be needed", async () => {
    using sql = sqliteD1();
    const { publish, notifications } = await phone(sql.db);
    using sent = apple();
    await publish({ ...thread, phase: "completed", alertId: "run-1" });
    await publish({ ...thread, phase: "running", alertId: undefined });
    await publish(null);
    expect(sent).not.toHaveBeenCalled();
    await publish({ ...thread, phase: "failed", alertId: "run-2" });
    expect(sent).toHaveBeenCalledTimes(1);

    await notifications.unregister("user_owner", "phone");
    await publish({ ...thread, alertId: "request-3" });
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("lets the host retry when Apple is down, and forgets a dead phone token", async () => {
    using sql = sqliteD1();
    const { publish } = await phone(sql.db);
    let reply = () => new Response(null, { status: 503 });
    using sent = apple(() => reply());
    await expect(publish(thread)).rejects.toMatchObject({ status: 503 });
    reply = () => Response.json({ reason: "Unregistered" }, { status: 410 });
    await expect(publish(thread)).resolves.toMatchObject({
      deliveries: [{ ok: false, apnsReason: "Unregistered" }],
    });
    await publish({ ...thread, alertId: "request-2" });
    expect(sent).toHaveBeenCalledTimes(2);
  });

  describe("the Live Activity card", () => {
    const at = Date.parse("2026-12-24T12:00:00.000Z");
    const iso = () => workerIsoDate();
    const working = (step: string, previousStep?: string) => ({
      ...thread,
      phase: "running",
      alertId: undefined,
      detail: undefined,
      step: { kind: step },
      ...(previousStep === undefined ? {} : { previousStep: { kind: previousStep } }),
      startedAt: "2026-12-24T11:58:00.000Z",
      updatedAt: iso(),
    });
    async function card(db: D1Database) {
      vi.useFakeTimers({ now: at, toFake: ["Date", "setTimeout"] });
      const f = await phone(db);
      const sent = apple();
      const start = () =>
        f.notifications.cards.register("user_owner", {
          deviceId: "phone",
          activityPushToken: "card-1",
          cardVersion: 1,
        });
      const pushes = () =>
        sent.mock.calls.map((call) => {
          const body = payload(call);
          const headers = new Headers(call[1]?.headers);
          const props = body.aps["content-state"]?.props;
          return {
            to: String(call[0]).split("/").at(-1),
            type: headers.get("apns-push-type"),
            priority: headers.get("apns-priority"),
            aps: body.aps,
            content: props === undefined ? null : JSON.parse(props),
          };
        });
      return {
        ...f,
        start,
        pushes,
        last: () => pushes().at(-1)!,
        lastCard: () => pushes().findLast((push) => push.type === "liveactivity")!,
        [Symbol.dispose]: () => {
          sent.mockRestore();
          vi.useRealTimers();
        },
      };
    }

    it("follows one chat's steps quietly, each carrying the step it replaces", async () => {
      using sql = sqliteD1();
      using f = await card(sql.db);
      expect(await f.publish(working("read"))).toMatchObject({ showsSteps: false });
      expect(f.pushes()).toEqual([]);

      expect(await f.start()).toBe("registered");
      expect(f.last()).toMatchObject({ to: "card-1", type: "liveactivity", priority: "5" });
      expect(f.last().content).toMatchObject({
        now: { scene: "work", title: "Fix checkout", step: { kind: "read" } },
        sequence: 1,
      });

      vi.advanceTimersByTime(10_000);
      expect(await f.publish(working("edit", "read"))).toMatchObject({ showsSteps: true });
      expect(f.last()).toMatchObject({
        priority: "5",
        aps: { event: "update", "stale-date": at / 1000 + 10 + 600 },
        content: {
          now: { step: { kind: "edit" }, previousStep: { kind: "read" } },
          was: { step: { kind: "read" } },
          sequence: 2,
        },
      });
      expect(f.last().content.rolls).toBe(2);

      // The app registers again each time it opens. Nothing changed, so nothing is sent.
      const count = f.pushes().length;
      await f.start();
      await f.publish(working("edit", "read"));
      expect(f.pushes()).toHaveLength(count);
      // Later the same card is only renewed, and does not play its change twice.
      vi.advanceTimersByTime(4 * 60_000);
      await f.publish(working("edit", "read"));
      expect(f.pushes()).toHaveLength(count + 1);
      expect(f.last().content.sequence).toBe(2);
    });

    it("rings on the card, and leaves a quiet notification beside it", async () => {
      using sql = sqliteD1();
      using f = await card(sql.db);
      await f.notifications.register("user_owner", {
        ...device,
        preferences: { ...device.preferences, notifyOnCompletion: true },
      });
      await f.publish(working("read"));
      await f.start();
      const before = f.pushes().length;

      vi.advanceTimersByTime(5000);
      await f.publish({ ...thread, choices: ["Postgres", "SQLite"], updatedAt: iso() });
      expect(f.pushes()).toHaveLength(before + 2);
      // Apple accepts an update for a card that was swiped away, so the list always gets a copy.
      expect(f.last()).toMatchObject({ to: "token-1", aps: { "interruption-level": "passive" } });
      expect(f.lastCard()).toMatchObject({
        type: "liveactivity",
        priority: "10",
        aps: { alert: { title: "Fix checkout" } },
        content: {
          now: { scene: "ask", requestId: "request-1", choices: ["Postgres", "SQLite"] },
          was: { scene: "work" },
        },
      });
      expect(f.lastCard().aps["stale-date"]).toBeUndefined();

      vi.advanceTimersByTime(5000);
      await f.publish({ ...thread, phase: "completed", alertId: "run-1", updatedAt: iso() });
      const [done, notification] = f.pushes().slice(-2);
      expect(done).toMatchObject({ type: "liveactivity", content: { now: { scene: "done" } } });
      expect(notification).toMatchObject({
        to: "token-1",
        aps: { "interruption-level": "passive" },
      });
      expect(notification?.aps.sound).toBeUndefined();

      await vi.advanceTimersByTimeAsync(12_000);
      await Promise.all(f.later);
      expect(f.last().aps).toMatchObject({ event: "end", "dismissal-date": at / 1000 + 10 + 900 });
      // The next chat needs a new card, which must not open on the result of the last one.
      await f.start();
      expect(f.last().aps.event).toBe("end");
      const beforeUnpopulated = f.pushes().length;
      vi.advanceTimersByTime(60_000);
      await f.notifications.cards.endUnpopulated();
      expect(f.pushes()).toHaveLength(beforeUnpopulated);
      vi.advanceTimersByTime(61_000);
      await f.notifications.cards.endUnpopulated();
      expect(f.pushes()).toHaveLength(beforeUnpopulated + 1);
      expect(f.last().aps.event).toBe("end");
    });

    it("shows several chats as one card, and the one that needs the user first", async () => {
      using sql = sqliteD1();
      using f = await card(sql.db);
      await f.publish(working("read"));
      await f.start();
      const second = { ...working("test"), threadId: "thread-2", threadTitle: "Dark mode" };
      const link = { deepLink: `${thread.deepLink}-2` };
      expect(await f.publish({ ...second, ...link }, "thread-2")).toMatchObject({
        showsSteps: true,
      });
      expect(f.last().content.now).toMatchObject({
        scene: "many",
        title: "Fix checkout",
        count: 2,
        others: [{ title: "Dark mode", phase: "running", step: { kind: "test" } }],
      });
      await f.publish({ ...second, ...link, pinned: true }, "thread-2");
      expect(f.last().content.now).toMatchObject({
        title: "Dark mode",
        others: [{ title: "Fix checkout" }],
      });
      await f.publish(
        { ...second, phase: "waiting_for_approval", alertId: "request-9", detail: "Run: npm test" },
        "thread-2",
      );
      expect(f.lastCard().content.now).toMatchObject({ scene: "approve", title: "Dark mode" });
      await f.publish(null, "thread-2");
      expect(f.last().content.now).toMatchObject({ scene: "work", title: "Fix checkout" });
      await f.publish(null);
      expect(f.last().aps.event).toBe("end");
    });

    it("falls back to a notification when the card is gone, and tells a stale card it was lost", async () => {
      using sql = sqliteD1();
      using f = await card(sql.db);
      await f.publish(working("read"));
      await f.start();
      vi.advanceTimersByTime(11 * 60_000);
      await f.publish(working("read"));
      expect(f.last().content.was.scene).toBe("lost");

      vi.mocked(globalThis.fetch).mockImplementation(async (url) =>
        String(url).endsWith("card-1")
          ? Response.json({ reason: "ExpiredToken" }, { status: 410 })
          : new Response(null, { status: 200 }),
      );
      vi.advanceTimersByTime(1000);
      await f.publish({ ...thread, updatedAt: iso() });
      expect(f.last()).toMatchObject({ to: "token-1", aps: { sound: "default" } });
      const count = f.pushes().length;
      await f.publish(working("edit"));
      expect(f.pushes()).toHaveLength(count);
    });

    it("keeps every update within Apple's 4 KB", async () => {
      using sql = sqliteD1();
      using f = await card(sql.db);
      const long = "\u8bbe\u8ba1".repeat(400);
      const wordy = (id: string) => ({
        ...working("read"),
        threadId: id,
        threadTitle: long,
        projectTitle: long,
      });
      await f.publish(wordy("thread-1"));
      await f.start();
      for (const id of ["a", "b", "c", "d", "e"]) await f.publish(wordy(id), id);
      await f.publish({ ...wordy("a"), phase: "waiting_for_input", detail: long }, "a");
      const bodies = vi.mocked(globalThis.fetch).mock.calls.map(([, init]) => String(init?.body));
      expect(Math.max(...bodies.map((body) => new TextEncoder().encode(body).length))).toBeLessThan(
        4097,
      );
      expect(f.lastCard().content.now).toMatchObject({ scene: "ask" });
    });

    it("never says a silent host is working, and clears an unlinked one", async () => {
      using sql = sqliteD1();
      using f = await card(sql.db);
      await f.publish(working("read"));
      await f.start();
      const count = f.pushes().length;
      for (let minutes = 0; minutes < 60; minutes += 5) {
        vi.advanceTimersByTime(5 * 60_000);
        await f.notifications.cards.endIdle();
        await f.start();
      }
      expect(f.pushes()).toHaveLength(count + 1);
      expect(f.last().content.now).toMatchObject({ scene: "lost", host: "Test" });
      await f.publish(working("read"));
      expect(f.last().content).toMatchObject({
        now: { scene: "work", host: "Test" },
        was: { scene: "lost", host: "Test" },
      });
      await f.publish(working("read"), "thread-1", "Studio PC");
      expect(f.last().content.now.host).toBe("Studio PC");

      await f.publish({ ...thread, updatedAt: iso() });
      expect(f.lastCard().content.now.scene).toBe("ask");
      await f.notifications.cards.forgetEnvironment("user_owner", "env-test");
      expect(f.last().aps.event).toBe("end");
    });

    it("asks a quiet host if it is there, and says so when it is not", async () => {
      using sql = sqliteD1();
      using f = await card(sql.db);
      await f.publish(working("read"));
      await f.start();
      const count = f.pushes().length;
      const answers: boolean[] = [];
      const reaches = vi.fn(async () => answers.shift() ?? false);
      const check = async () => {
        const checked = f.notifications.cards.checkHosts(reaches);
        await vi.advanceTimersByTimeAsync(20_000);
        await checked;
      };

      await check();
      expect(reaches).not.toHaveBeenCalled();
      vi.advanceTimersByTime(60_000);
      answers.push(true);
      await check();
      answers.push(false, true);
      await check();
      expect(reaches).toHaveBeenCalledTimes(3);
      expect(f.pushes()).toHaveLength(count);

      await check();
      expect(f.pushes()).toHaveLength(count + 1);
      expect(f.last()).toMatchObject({
        priority: "10",
        content: { now: { scene: "lost", host: "Test" }, was: { scene: "work" } },
      });
      await check();
      expect(f.pushes()).toHaveLength(count + 1);
      answers.push(true);
      await check();
      expect(f.pushes()).toHaveLength(count + 2);
      expect(f.last().content).toMatchObject({ now: { scene: "work" }, was: { scene: "lost" } });
    });

    it("ignores a copy of an older signed update, also once the chat is off the card", async () => {
      using sql = sqliteD1();
      using f = await card(sql.db);
      const at = workerNow();
      const send = (state: object | null, signedAt: number | null) =>
        f.publish(state, "thread-1", undefined, signedAt);
      await send(working("read"), at);
      await send(working("edit"), at + 1);
      const stale = { status: 409, reason: "stale_activity" };
      await expect(send(working("edit"), at + 1)).rejects.toMatchObject(stale);
      await expect(send(working("read"), at)).rejects.toMatchObject(stale);
      expect(await f.notifications.cards.card("user_owner")).toMatchObject({
        step: { kind: "edit" },
      });
      await send(null, at + 2);
      vi.advanceTimersByTime(5 * 60_000);
      await f.notifications.cards.endIdle();
      await expect(send(working("edit"), at + 1)).rejects.toMatchObject(stale);
      expect(await f.notifications.cards.card("user_owner")).toBeNull();

      vi.advanceTimersByTime(1000);
      await send(working("test"), null);
      expect(await f.notifications.cards.card("user_owner")).toMatchObject({
        step: { kind: "test" },
      });
    });

    it("lets the host retry a result that only the card got, in silence", async () => {
      using sql = sqliteD1();
      using f = await card(sql.db);
      await f.publish(working("read"));
      await f.start();
      let status = 503;
      vi.mocked(globalThis.fetch).mockImplementation(async (url) =>
        String(url).endsWith("card-1")
          ? new Response(null, { status: 200 })
          : new Response(null, { status }),
      );
      const failed = { ...thread, phase: "failed", threadId: "thread-2", updatedAt: iso() };
      await expect(f.publish(failed, "thread-2")).rejects.toMatchObject({ status: 503 });
      status = 200;
      await f.publish(failed, "thread-2");
      expect(f.last()).toMatchObject({ to: "token-1", aps: { sound: "default" } });
    });
  });

  describe("permanent tunnels, boot fast-path, and wildcard port proxy", () => {
    it("keeps personal tunnels alive across CLI releaseOnly shutdown and deletes only on unlink", async () => {
      using sql = sqliteD1();
      const f = await fixture(sql.db);
      const cfCalls: Array<{ url: string; method: string }> = [];
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        cfCalls.push({ url, method });
        if (url.includes("/cfd_tunnel?name=")) return Response.json({ success: true, result: [] });
        if (url.endsWith("/cfd_tunnel") && method === "POST")
          return Response.json({
            success: true,
            result: { id: "tun-keep", name: "sled-managedendpoint" },
          });
        if (url.endsWith("/configurations")) return Response.json({ success: true, result: {} });
        if (url.includes("/dns_records?name=")) return Response.json({ success: true, result: [] });
        if (url.endsWith("/dns_records") && method === "POST")
          return Response.json({ success: true, result: { id: "dns-keep" } });
        if (url.endsWith("/token"))
          return Response.json({ success: true, result: "connector-token" });
        return Response.json({ success: true, result: {} });
      });
      try {
        const linked = await f.relay.link(f.env.OWNER_USER_ID, await f.makeLink());
        expect(linked.ok).toBe(true);
        cfCalls.length = 0;

        // Shutdown releaseOnly must NOT delete the tunnel and returns ok:false so CloudLink keeps its token.
        const releaseResult = await f.relay.remove(f.env.OWNER_USER_ID, "env-test", true);
        expect(releaseResult).toEqual({ ok: false });
        expect(cfCalls).toHaveLength(0);

        // Full unlink still deletes the tunnel and DNS.
        fetchSpy.mockImplementation(async (input, init) => {
          const url = String(input);
          const method = init?.method ?? "GET";
          cfCalls.push({ url, method });
          if (url.includes("/cfd_tunnel?name="))
            return Response.json({
              success: true,
              result: [{ id: "tun-keep", name: linked.endpointRuntime.tunnelName }],
            });
          return Response.json({ success: true, result: {} });
        });
        const unlinkResult = await f.relay.remove(f.env.OWNER_USER_ID, "env-test", false);
        expect(unlinkResult).toEqual({ ok: true });
        expect(cfCalls.some((c) => c.method === "DELETE" && c.url.endsWith("/tun-keep"))).toBe(
          true,
        );
        expect(cfCalls.some((c) => c.method === "DELETE" && c.url.endsWith("/dns-keep"))).toBe(
          true,
        );
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it("uses 0 Cloudflare calls when boot origin matches and 1 call when only local port changes", async () => {
      using sql = sqliteD1();
      const f = await fixture(sql.db);
      const cfCalls: Array<{ url: string; method: string; body?: string }> = [];
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        cfCalls.push({
          url,
          method,
          ...(typeof init?.body === "string" ? { body: init.body } : {}),
        });
        if (url.includes("/cfd_tunnel?name=")) return Response.json({ success: true, result: [] });
        if (url.endsWith("/cfd_tunnel") && method === "POST")
          return Response.json({ success: true, result: { id: "tun-fast", name: "t" } });
        if (url.endsWith("/configurations")) return Response.json({ success: true, result: {} });
        if (url.includes("/dns_records?name=")) return Response.json({ success: true, result: [] });
        if (url.endsWith("/dns_records") && method === "POST")
          return Response.json({ success: true, result: { id: "dns-fast" } });
        if (url.endsWith("/token")) return Response.json({ success: true, result: "tok" });
        return Response.json({ success: true, result: {} });
      });
      try {
        const linked = await f.relay.link(f.env.OWNER_USER_ID, await f.makeLink());
        const makeRegisterRequest = async (port: number) => {
          const origin = { localHttpHost: "127.0.0.1", localHttpPort: port };
          const now = Math.floor(workerNow() / 1000);
          const proof = await new SignJWT({
            iss: "t3-env:env-test",
            aud: f.env.RELAY_URL,
            sub: "env-test",
            jti: workerUuid(),
            iat: now,
            exp: now + 120,
            environmentId: "env-test",
            cloudUserId: f.env.OWNER_USER_ID,
            action: "register",
            tunnelId: "tun-fast",
            origin,
          })
            .setProtectedHeader({ alg: "EdDSA", typ: "t3-env-managed-tunnel-recovery+jwt" })
            .sign(f.environment.privateKey);
          return new Request(`${f.env.RELAY_URL}/v1/environments/env-test/tunnel/recovery`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${linked.environmentCredential}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              cloudUserId: f.env.OWNER_USER_ID,
              tunnelId: "tun-fast",
              origin,
              proof,
            }),
          });
        };

        cfCalls.length = 0;
        const unchanged = await f.relay.recover(await makeRegisterRequest(3773), "env-test", true);
        expect(unchanged).toEqual({ status: "ready" });
        expect(cfCalls).toHaveLength(0);

        const portChanged = await f.relay.recover(
          await makeRegisterRequest(4555),
          "env-test",
          true,
        );
        expect(portChanged).toEqual({ status: "ready" });
        expect(cfCalls).toHaveLength(1);
        expect(cfCalls[0]?.method).toBe("PUT");
        expect(cfCalls[0]?.url).toContain("/cfd_tunnel/tun-fast/configurations");
        expect(cfCalls[0]?.body).toContain("http://127.0.0.1:4555");
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it("enforces private-by-default auth, single-use launch tickets, and signed proxying on p-<port>-<suffix>", async () => {
      using sql = sqliteD1();
      const f = await fixture(sql.db);
      const jwksUrl = `${f.env.CLERK_ISSUER}/.well-known/jwks.json`;
      const forwarded: Array<{ url: string; headers: Headers }> = [];
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === jwksUrl) return Response.json({ keys: [f.jwk] });
        if (url.includes("/cfd_tunnel?name=")) return Response.json({ success: true, result: [] });
        if (url.endsWith("/cfd_tunnel"))
          return Response.json({ success: true, result: { id: "tun-port", name: "t" } });
        if (url.endsWith("/configurations")) return Response.json({ success: true, result: {} });
        if (url.includes("/dns_records?name=")) return Response.json({ success: true, result: [] });
        if (url.endsWith("/dns_records"))
          return Response.json({ success: true, result: { id: "dns-port" } });
        if (url.endsWith("/token")) return Response.json({ success: true, result: "tok" });
        if (url.includes("/api/t3-connect/port-proxy/") || url.endsWith("/api/health")) {
          forwarded.push({ url, headers: new Headers(init?.headers) });
          return new Response("hello-from-dev-server", {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        return new Response("not found", { status: 404 });
      });
      const ctx = { waitUntil: () => {} } as unknown as ExecutionContext;
      try {
        const linked = await f.relay.link(f.env.OWNER_USER_ID, await f.makeLink());
        const suffix = new URL(linked.endpoint.httpBaseUrl).hostname
          .replace(/^sled-/u, "")
          .replace(/\.example\.test$/u, "");
        const portHost = `p-3000-${suffix}.example.test`;
        const clerkJwt = await f.userToken();

        // 1. Self-port (3773) is refused with 403.
        const selfPortRes = await worker.fetch(
          new Request(`${f.env.RELAY_URL}/v1/environments/env-test/port-url`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${clerkJwt}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ port: 3773 }),
          }),
          f.env,
          ctx,
        );
        expect(selfPortRes.status).toBe(403);

        // 2. Unauthenticated request to private port is blocked at edge with 401.
        const unauthRes = await worker.fetch(
          new Request(`https://${portHost}/dashboard?tab=1`),
          f.env,
          ctx,
        );
        expect(unauthRes.status).toBe(401);
        expect(forwarded).toHaveLength(0);

        // 3. Mint a private port launchUrl.
        const mintRes = await worker.fetch(
          new Request(`${f.env.RELAY_URL}/v1/environments/env-test/port-url`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${clerkJwt}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ port: 3000, path: "/dashboard?tab=1" }),
          }),
          f.env,
          ctx,
        );
        expect(mintRes.status).toBe(200);
        const minted = (await mintRes.json()) as {
          url: string;
          launchUrl: string;
          visibility: string;
        };
        expect(minted.visibility).toBe("private");
        expect(minted.url).toBe(`https://${portHost}/dashboard?tab=1`);
        expect(minted.launchUrl).toContain("/_sled_port_auth?ticket=");

        // 4. Redeem one-time launchUrl -> 302 + HttpOnly cookie; replay fails with 401.
        const redeemRes = await worker.fetch(new Request(minted.launchUrl), f.env, ctx);
        expect(redeemRes.status).toBe(302);
        expect(redeemRes.headers.get("location")).toBe(`https://${portHost}/dashboard?tab=1`);
        const setCookie = redeemRes.headers.get("set-cookie") ?? "";
        expect(setCookie).toContain("sled_port_session=");
        expect(setCookie).toContain("HttpOnly");
        expect(setCookie).toContain("Secure");
        const replayRes = await worker.fetch(new Request(minted.launchUrl), f.env, ctx);
        expect(replayRes.status).toBe(401);

        // 5. Request with cookie succeeds, strips sled_port_session cookie, and signs proof.
        const sessionCookie = setCookie.split(";")[0]!;
        const proxiedRes = await worker.fetch(
          new Request(`https://${portHost}/dashboard?tab=1`, {
            headers: { cookie: `${sessionCookie}; app_session=abc123` },
          }),
          f.env,
          ctx,
        );
        expect(proxiedRes.status).toBe(200);
        expect(await proxiedRes.text()).toBe("hello-from-dev-server");
        expect(forwarded).toHaveLength(1);
        expect(forwarded[0]?.url).toBe(
          `${linked.endpoint.httpBaseUrl}/api/t3-connect/port-proxy/3000/dashboard?tab=1`,
        );
        expect(forwarded[0]?.headers.get("cookie")).toBe("app_session=abc123");
        expect(forwarded[0]?.headers.get("x-sled-port-proxy-proof")).toBeTruthy();
        expect(forwarded[0]?.headers.get("x-forwarded-host")).toBe(portHost);

        // 6. Marking public allows unauthenticated requests (e.g. webhooks); unpublishing restores 401.
        const pubRes = await worker.fetch(
          new Request(`${f.env.RELAY_URL}/v1/environments/env-test/port-url`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${clerkJwt}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ port: 3000, visibility: "public" }),
          }),
          f.env,
          ctx,
        );
        expect(pubRes.status).toBe(200);
        const publicHit = await worker.fetch(
          new Request(`https://${portHost}/webhook`),
          f.env,
          ctx,
        );
        expect(publicHit.status).toBe(200);

        const unpubRes = await worker.fetch(
          new Request(`${f.env.RELAY_URL}/v1/environments/env-test/exposed-ports/3000`, {
            method: "DELETE",
            headers: { authorization: `Bearer ${clerkJwt}` },
          }),
          f.env,
          ctx,
        );
        expect(unpubRes.status).toBe(200);
        const blockedAgain = await worker.fetch(
          new Request(`https://${portHost}/webhook`),
          f.env,
          ctx,
        );
        expect(blockedAgain.status).toBe(401);

        // 7. Non-port-proxy, non-relay hostnames on the wildcard route pass straight through.
        const passthrough = await worker.fetch(
          new Request(`${linked.endpoint.httpBaseUrl}/api/health`),
          f.env,
          ctx,
        );
        expect(passthrough.status).toBe(200);
        expect(forwarded.at(-1)?.url).toBe(`${linked.endpoint.httpBaseUrl}/api/health`);
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });
});
