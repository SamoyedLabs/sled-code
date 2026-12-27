import { workerNow, workerUuid } from "./platform.ts";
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
import { hash } from "./security.ts";
import { type RelayBindings } from "./config.ts";
import { validateOrigin } from "./tunnels.ts";
import worker from "./worker.ts";

function sqliteD1() {
  const sqlite = new NodeSqlite.DatabaseSync(":memory:");
  for (const migration of [
    "0001_connect.sql",
    "0002_notifications.sql",
    "0003_machine_sync.sql",
    "0004_connected_apps.sql",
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

describe("machine sync", () => {
  it("shares encrypted items only between machines an owner's machine added", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    for (const id of ["mac", "studio"])
      await sql.db
        .prepare(
          "INSERT INTO environments(id,user_id,public_key,label,hostname,tunnel_name,origin_json,credential_hash,linked_at) VALUES (?,'user_owner','key',?,?,?,'{}',?,'2026-01-01')",
        )
        .bind(id, id, id, id, await hash(`${id}-credential`))
        .run();
    const call = async (machine: string, action: string, body: object, credential = machine) => {
      const response = await worker.fetch(
        new Request(`https://relay.example.test/v1/environments/${machine}/sync/${action}`, {
          method: "POST",
          headers: { authorization: `Bearer ${credential}-credential` },
          body: JSON.stringify(body),
        }),
        f.env,
        { waitUntil() {} } as unknown as ExecutionContext,
      );
      const result = (await response.json()) as { error?: string; [key: string]: unknown };
      return result.error ?? result;
    };
    const pull = (machine: string, since = 0, publicKey = `${machine}-key`) =>
      call(machine, "pull", { publicKey, since });
    const add = (by: string, machine: string, publicKey = `${machine}-key`) =>
      call(by, "member", { environmentId: machine, sealedKey: `sealed-${machine}`, publicKey });
    const item = { id: "a".repeat(64), data: "x".repeat(3_100_000) };

    expect(await pull("mac")).toMatchObject({ sealedKey: null, items: [] });
    expect(await call("mac", "pull", {}, "studio")).toBe("invalid_environment_credential");
    expect(await call("mac", "push", { item })).toBe("machine_not_synced");
    await pull("studio");
    expect(await add("studio", "mac")).toBe("sync_membership_changed");
    expect(await add("mac", "mac")).toEqual({ ok: true });
    expect(await add("studio", "studio")).toBe("sync_membership_changed");

    expect(await call("mac", "push", { item })).toEqual({ ok: true });
    expect(await pull("studio")).toMatchObject({ sealedKey: null, items: [] });
    expect(await add("mac", "studio", "swapped-key")).toBe("sync_membership_changed");
    expect(await add("mac", "studio")).toEqual({ ok: true });
    expect(await pull("studio")).toMatchObject({
      sealedKey: "sealed-studio",
      items: [item],
      revision: 1,
      more: false,
      machines: [{ environmentId: "mac", synced: true }, { synced: true }],
    });
    await call("studio", "push", { item: { ...item, data: null } });
    expect(await pull("mac", 1)).toMatchObject({
      items: [{ id: item.id, data: null }],
      revision: 2,
    });

    // A machine that lost its key, and one removed from Sled Connect, stop syncing.
    expect(await pull("studio", 0, "new-key")).toMatchObject({ sealedKey: null });
    await sql.db.prepare("UPDATE environments SET revoked=1 WHERE id='mac'").run();
    expect(await add("studio", "studio", "new-key")).toEqual({ ok: true });
    expect(await pull("studio", 0, "new-key")).toMatchObject({ items: [] });
  });
});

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

  it("publishes connected apps beside the machine until it takes them back or unlinks", async () => {
    using sql = sqliteD1();
    const f = await fixture(sql.db);
    using cloudflare = cloudflareFetch(f.jwk);
    const { environmentCredential } = await f.relay.link("user_owner", await f.makeLink());
    const setApps = async (port: unknown, credential = environmentCredential) => {
      const response = await worker.fetch(
        new Request("https://relay.example.test/v1/environments/env-test/apps", {
          method: "POST",
          headers: { authorization: `Bearer ${credential}` },
          body: JSON.stringify({ port }),
        }),
        f.env,
        { waitUntil: vi.fn<ExecutionContext["waitUntil"]>() } as unknown as ExecutionContext,
      );
      return response.status === 200 ? response.json() : response.status;
    };
    const ingress = () => {
      const call = cloudflare.mock.calls.findLast(([url]) =>
        String(url).endsWith("/configurations"),
      );
      return JSON.parse(String(call![1]!.body)).config.ingress;
    };
    const { hostname } = await f.relay.store.environment("env-test", "user_owner");
    const machine = { hostname, service: "http://127.0.0.1:3773" };
    const apps = {
      hostname: hostname.replace("sled-", "apps-"),
      service: "http://127.0.0.1:47880",
    };
    const rest = { service: "http_status:404" };

    expect(await setApps(47880, "someone-else")).toBe(401);
    expect(await setApps(0)).toBe(400);
    expect(await setApps(47880)).toEqual({ url: `https://${apps.hostname}` });
    expect(ingress()).toEqual([machine, apps, rest]);
    // Linking again rewrites the whole tunnel configuration.
    await f.relay.link("user_owner", await f.makeLink());
    expect(ingress()).toEqual([machine, apps, rest]);
    const { environmentCredential: renewed } = await f.relay.link("user_owner", await f.makeLink());
    expect(await setApps(null, renewed)).toEqual({ url: null });
    expect(ingress()).toEqual([machine, rest]);
    expect(await setApps(47880, renewed)).toEqual({ url: `https://${apps.hostname}` });
    await f.relay.remove("user_owner", "env-test", false);
    await f.relay.link("user_owner", await f.makeLink());
    expect(ingress()).toEqual([machine, rest]);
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
    const notifications = new RelayNotifications(f.relay);
    await notifications.register("user_owner", device);
    const environment = await f.relay.store.environment("env-test", "user_owner");
    const publish = async (state: object | null) => {
      const now = Math.floor(workerNow() / 1000);
      const proof = await new SignJWT({
        iss: "t3-env:env-test",
        aud: f.env.RELAY_URL,
        sub: "env-test",
        jti: workerUuid(),
        iat: now,
        exp: now + 120,
        environmentId: "env-test",
        threadId: "thread-1",
        state,
      })
        .setProtectedHeader({ alg: "EdDSA", typ: "t3-env-activity+jwt" })
        .sign(f.environment.privateKey);
      return notifications.publishThread(environment, "thread-1", { proof, state });
    };
    return { publish, notifications };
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
});
