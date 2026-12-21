// oxlint-disable effecttsgo/node-builtin-import -- shared server/engine authentication boundary.
import * as NodeCrypto from "node:crypto";

export interface FilesPrincipalBindingRequest {
  readonly principal: string;
  readonly hostId: string;
  readonly method: string;
  readonly path: string;
  readonly bodySha256: string;
}
const domain = "sled-files-principal-v1\n";
const fail = (): never => {
  throw new Error("Invalid Files principal binding");
};
const signature = (secret: string, payload: string) =>
  NodeCrypto.createHmac("sha256", secret)
    .update(domain + payload)
    .digest();
const validRequest = (request: FilesPrincipalBindingRequest) =>
  request.principal.length > 0 &&
  request.principal.length <= 256 &&
  request.hostId.length > 0 &&
  request.hostId.length <= 256 &&
  request.method === "POST" &&
  [
    "/v1/sled/files/upload",
    "/v1/sled/files/upload-status",
    "/v1/sled/files/upload-cancel",
    "/v1/sled/files/send",
    "/v1/sled/files/channel-send",
  ].includes(request.path) &&
  /^[a-f0-9]{64}$/.test(request.bodySha256);

/** Called only with the authenticated Sled caller; never accept a caller-supplied principal. */
export function signFilesPrincipalBinding(
  secret: string,
  request: FilesPrincipalBindingRequest,
  now: number,
): string {
  if (!secret || !validRequest(request) || !Number.isSafeInteger(now)) return fail();
  const payload = Buffer.from(
    JSON.stringify({ v: 1, ...request, issuedAt: now, expiresAt: now + 30_000 }),
  ).toString("base64url");
  return `${payload}.${signature(secret, payload).toString("base64url")}`;
}

/** A normal upstream member cannot choose a Sled owner by sending an unsigned header. */
export function verifyFilesPrincipalBinding(
  secret: string,
  token: string,
  expected: Omit<FilesPrincipalBindingRequest, "principal">,
  now: number,
): string {
  if (!secret || token.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
    return fail();
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return fail();
  const actual = Buffer.from(mac, "base64url"),
    wanted = signature(secret, payload);
  if (actual.length !== wanted.length || !NodeCrypto.timingSafeEqual(actual, wanted)) return fail();
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return fail();
  }
  if (typeof value !== "object" || value === null) return fail();
  const claim = value as Record<string, unknown>;
  if (
    claim.v !== 1 ||
    typeof claim.principal !== "string" ||
    typeof claim.hostId !== "string" ||
    typeof claim.method !== "string" ||
    typeof claim.path !== "string" ||
    typeof claim.bodySha256 !== "string" ||
    typeof claim.issuedAt !== "number" ||
    typeof claim.expiresAt !== "number"
  )
    return fail();
  const request = {
    principal: claim.principal,
    hostId: claim.hostId,
    method: claim.method,
    path: claim.path,
    bodySha256: claim.bodySha256,
  };
  if (
    !validRequest(request) ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(claim.issuedAt) ||
    claim.expiresAt !== claim.issuedAt + 30_000 ||
    now < claim.issuedAt ||
    now >= claim.expiresAt ||
    request.hostId !== expected.hostId ||
    request.method !== expected.method ||
    request.path !== expected.path ||
    request.bodySha256 !== expected.bodySha256
  )
    return fail();
  return request.principal;
}
