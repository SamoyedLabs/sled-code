import * as Schema from "effect/Schema";
import { RelayError } from "./config.ts";
import { workerFetch, workerIsoDate, workerUuid } from "./platform.ts";
import type { PersonalRelay } from "./relay.ts";
import type { EnvironmentRow } from "./store.ts";

export const PORT_AUTH_PATH = "/_sled_port_auth";
export const PORT_SESSION_COOKIE = "sled_port_session";
export const PORT_PROXY_PROOF_HEADER = "x-sled-port-proxy-proof";
export const PORT_PROXY_TICKET_TYP = "sled-port-ticket+jwt";
export const PORT_PROXY_SESSION_TYP = "sled-port-session+jwt";
export const PORT_PROXY_PROOF_TYP = "sled-port-proxy+jwt";

const TICKET_TTL_SECONDS = 300;
const SESSION_TTL_SECONDS = 24 * 60 * 60;
const PROXY_PROOF_TTL_SECONDS = 60;

const PortUrlRequestSchema = Schema.Struct({
  port: Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(65535),
  ),
  path: Schema.optional(Schema.String.check(Schema.isMaxLength(2048))),
  visibility: Schema.optional(Schema.Literals(["private", "public"])),
});
const decodePortUrlRequest = Schema.decodeUnknownSync(PortUrlRequestSchema);

const StoredOriginSchema = Schema.fromJsonString(
  Schema.Struct({
    localHttpHost: Schema.String,
    localHttpPort: Schema.Number,
  }),
);
const decodeStoredOrigin = Schema.decodeUnknownSync(StoredOriginSchema);

export interface ParsedPortProxyHost {
  readonly port: number;
  readonly suffix: string;
  readonly environmentHostname: string;
  readonly host: string;
}

export function parsePortProxyHost(
  hostname: string,
  tunnelDomain: string,
): ParsedPortProxyHost | null {
  const normalizedHost = hostname.toLowerCase();
  const normalizedDomain = tunnelDomain.toLowerCase();
  const suffixWithDot = `.${normalizedDomain}`;
  if (!normalizedHost.endsWith(suffixWithDot)) return null;
  const label = normalizedHost.slice(0, -suffixWithDot.length);
  const match = /^p-([1-9]\d{0,4})-([a-f0-9]{16})$/u.exec(label);
  if (!match?.[1] || !match[2]) return null;
  const port = Number(match[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return {
    port,
    suffix: match[2],
    environmentHostname: `sled-${match[2]}.${normalizedDomain}`,
    host: normalizedHost,
  };
}

export function sanitizeRedirectPath(input: string | null | undefined): string {
  if (!input) return "/";
  const trimmed = input.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/";
  }
  if (/[\r\n]/u.test(trimmed)) return "/";
  return trimmed;
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) return part.slice(idx + 1).trim() || null;
  }
  return null;
}

function stripCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  const kept = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      if (!part) return false;
      const idx = part.indexOf("=");
      const key = (idx === -1 ? part : part.slice(0, idx)).trim();
      return key !== name;
    });
  return kept.length > 0 ? kept.join("; ") : null;
}

function suffixFromEnvironmentHostname(hostname: string, tunnelDomain: string): string | null {
  const normalizedHost = hostname.toLowerCase();
  const suffixWithDot = `.${tunnelDomain.toLowerCase()}`;
  if (!normalizedHost.endsWith(suffixWithDot)) return null;
  const label = normalizedHost.slice(0, -suffixWithDot.length);
  const match = /^sled-([a-f0-9]{16})$/u.exec(label);
  return match?.[1] ?? null;
}

function assertPortNotEnvironmentOrigin(row: EnvironmentRow, port: number): void {
  try {
    const origin = decodeStoredOrigin(row.origin_json);
    if (origin.localHttpPort === port) {
      throw new RelayError(403, "port_not_allowed");
    }
  } catch (error) {
    if (error instanceof RelayError) throw error;
  }
}

export class RelayPortProxy {
  readonly relay: PersonalRelay;
  readonly db: D1Database;

  constructor(relay: PersonalRelay) {
    this.relay = relay;
    this.db = relay.store.db;
  }

  private async isPortPublic(environmentId: string, port: number): Promise<boolean> {
    const row = await this.db
      .prepare("SELECT public FROM exposed_ports WHERE environment_id=? AND port=?")
      .bind(environmentId, port)
      .first<{ public: number }>();
    return row?.public === 1;
  }

  async listExposedPorts(userId: string, environmentId: string) {
    const row = await this.relay.store.environment(environmentId, userId);
    const suffix = suffixFromEnvironmentHostname(row.hostname, this.relay.env.TUNNEL_DOMAIN);
    const { results } = await this.db
      .prepare(
        "SELECT port, public, created_at FROM exposed_ports WHERE environment_id=? ORDER BY port",
      )
      .bind(row.id)
      .all<{ port: number; public: number; created_at: string }>();
    return {
      ports: results.map((entry) => ({
        port: entry.port,
        visibility: entry.public === 1 ? ("public" as const) : ("private" as const),
        url: suffix ? `https://p-${entry.port}-${suffix}.${this.relay.env.TUNNEL_DOMAIN}` : null,
        createdAt: entry.created_at,
      })),
    };
  }

  async unexposePort(userId: string, environmentId: string, port: number) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new RelayError(400, "invalid_port");
    }
    const row = await this.relay.store.environment(environmentId, userId);
    await this.db
      .prepare("DELETE FROM exposed_ports WHERE environment_id=? AND port=?")
      .bind(row.id, port)
      .run();
    return { ok: true, port, visibility: "private" as const };
  }

  async mintPortUrl(userId: string, environmentId: string, input: unknown) {
    const parsed = decodePortUrlRequest(input);
    const row = await this.relay.store.environment(environmentId, userId);
    if (!row.tunnel_id) throw new RelayError(503, "environment_offline");
    assertPortNotEnvironmentOrigin(row, parsed.port);
    const suffix = suffixFromEnvironmentHostname(row.hostname, this.relay.env.TUNNEL_DOMAIN);
    if (!suffix) throw new RelayError(500, "invalid_environment_hostname");
    await this.relay.tunnels.ensureWildcardDns();

    if (parsed.visibility === "public") {
      await this.db
        .prepare(
          "INSERT INTO exposed_ports(environment_id, port, public, created_at) VALUES (?, ?, 1, ?) ON CONFLICT(environment_id, port) DO UPDATE SET public=1",
        )
        .bind(row.id, parsed.port, workerIsoDate())
        .run();
    } else if (parsed.visibility === "private") {
      await this.db
        .prepare("DELETE FROM exposed_ports WHERE environment_id=? AND port=?")
        .bind(row.id, parsed.port)
        .run();
    }

    const isPublic =
      parsed.visibility !== undefined
        ? parsed.visibility === "public"
        : await this.isPortPublic(row.id, parsed.port);
    const safePath = sanitizeRedirectPath(parsed.path);
    const host = `p-${parsed.port}-${suffix}.${this.relay.env.TUNNEL_DOMAIN.toLowerCase()}`;
    const origin = `https://${host}`;
    const url = `${origin}${safePath}`;
    if (isPublic) {
      return {
        url,
        launchUrl: url,
        visibility: "public" as const,
        port: parsed.port,
        host,
      };
    }

    const claims = {
      ...this.relay.security.claims(userId, TICKET_TTL_SECONDS, origin),
      environmentId: row.id,
      port: parsed.port,
    };
    const ticket = await this.relay.security.sign(PORT_PROXY_TICKET_TYP, claims);
    const launchUrl = `${origin}${PORT_AUTH_PATH}?ticket=${encodeURIComponent(ticket)}&next=${encodeURIComponent(safePath)}`;
    return {
      url,
      launchUrl,
      visibility: "private" as const,
      port: parsed.port,
      host,
    };
  }

  async handleHostRequest(request: Request, target: ParsedPortProxyHost): Promise<Response> {
    const row = await this.db
      .prepare("SELECT * FROM environments WHERE hostname=? AND user_id=? AND revoked=0")
      .bind(target.environmentHostname, this.relay.env.OWNER_USER_ID)
      .first<EnvironmentRow>();
    if (!row || !row.tunnel_id) {
      return new Response("Environment not found or offline.", {
        status: 404,
        headers: { "cache-control": "no-store" },
      });
    }
    assertPortNotEnvironmentOrigin(row, target.port);

    const url = new URL(request.url);
    const origin = `https://${target.host}`;

    if (request.method === "GET" && url.pathname === PORT_AUTH_PATH) {
      const ticket = url.searchParams.get("ticket");
      if (!ticket) {
        return new Response("Missing port auth ticket.", {
          status: 401,
          headers: { "cache-control": "no-store" },
        });
      }
      const claims = await this.relay.security.verify(
        ticket,
        PORT_PROXY_TICKET_TYP,
        this.relay.env.MINT_PUBLIC_KEY,
        this.relay.issuer,
        origin,
        TICKET_TTL_SECONDS,
      );
      if (
        claims.sub !== this.relay.env.OWNER_USER_ID ||
        claims.environmentId !== row.id ||
        claims.port !== target.port ||
        typeof claims.jti !== "string" ||
        typeof claims.exp !== "number"
      ) {
        throw new RelayError(401, "invalid_port_ticket");
      }
      await this.relay.store.consumeNonce(`port-ticket:${claims.jti}`, claims.exp);
      const sessionClaims = {
        ...this.relay.security.claims(this.relay.env.OWNER_USER_ID, SESSION_TTL_SECONDS, origin),
        environmentId: row.id,
        port: target.port,
      };
      const sessionToken = await this.relay.security.sign(PORT_PROXY_SESSION_TYP, sessionClaims);
      const next = sanitizeRedirectPath(url.searchParams.get("next"));
      const headers = new Headers();
      headers.set("location", `${origin}${next}`);
      headers.set("cache-control", "no-store");
      headers.set(
        "set-cookie",
        `${PORT_SESSION_COOKIE}=${sessionToken}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`,
      );
      return new Response(null, { status: 302, headers });
    }

    const isPublic = await this.isPortPublic(row.id, target.port);
    if (!isPublic) {
      const cookieToken = readCookie(request.headers.get("cookie"), PORT_SESSION_COOKIE);
      if (!cookieToken) {
        return Response.json(
          { error: "port_auth_required" },
          { status: 401, headers: { "cache-control": "no-store" } },
        );
      }
      const sessionClaims = await this.relay.security.verify(
        cookieToken,
        PORT_PROXY_SESSION_TYP,
        this.relay.env.MINT_PUBLIC_KEY,
        this.relay.issuer,
        origin,
        SESSION_TTL_SECONDS,
      );
      if (
        sessionClaims.sub !== this.relay.env.OWNER_USER_ID ||
        sessionClaims.environmentId !== row.id ||
        sessionClaims.port !== target.port
      ) {
        throw new RelayError(401, "invalid_port_session");
      }
    }

    const proofClaims = {
      ...this.relay.security.claims(
        this.relay.env.OWNER_USER_ID,
        PROXY_PROOF_TTL_SECONDS,
        `t3-env:${row.id}`,
      ),
      environmentId: row.id,
      port: target.port,
      jti: workerUuid(),
    };
    const proof = await this.relay.security.sign(PORT_PROXY_PROOF_TYP, proofClaims);

    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.set(PORT_PROXY_PROOF_HEADER, proof);
    headers.set("x-forwarded-host", target.host);
    headers.set("x-forwarded-proto", "https");
    const cleanedCookie = stripCookie(request.headers.get("cookie"), PORT_SESSION_COOKIE);
    if (cleanedCookie === null) headers.delete("cookie");
    else headers.set("cookie", cleanedCookie);

    const upstreamUrl = `https://${row.hostname}/api/t3-connect/port-proxy/${target.port}${url.pathname}${url.search}`;
    const hasBody = !["GET", "HEAD"].includes(request.method.toUpperCase());
    return workerFetch(upstreamUrl, {
      method: request.method,
      headers,
      ...(hasBody ? { body: request.body } : {}),
      redirect: "manual",
    });
  }
}
