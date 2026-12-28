// oxlint-disable effecttsgo/node-builtin-import -- Node's TLS server takes PEM keys, which Effect's crypto cannot produce.
import * as NodeCrypto from "node:crypto";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ServerSecretStore from "./auth/ServerSecretStore.ts";

const SECRET_NAME = "local-network-certificate";

const LocalCertificateIdentity = Schema.Struct({
  /** PEM, as Node's TLS server takes them. */
  key: Schema.String,
  certificate: Schema.String,
});

export interface LocalCertificateIdentity {
  readonly key: string;
  readonly certificate: string;
  readonly fingerprint: string;
}

const identityJson = Schema.fromJsonString(LocalCertificateIdentity);
const encodeIdentity = Schema.encodeEffect(identityJson);
const decodeIdentity = Schema.decodeUnknownEffect(identityJson);

class LocalCertificateCreateError extends Schema.TaggedError<LocalCertificateCreateError>()(
  "LocalCertificateCreateError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to create the certificate for local HTTPS.";
  }
}

/**
 * The key this server proves itself with to clients that connect over the local network. No
 * authority signs for a private address, so clients compare the key with the fingerprint they
 * got when pairing or over an earlier connection. None when the key could not be loaded or
 * created, which leaves the listener on plain HTTP.
 */
export class LocalCertificate extends Context.Service<
  LocalCertificate,
  Option.Option<LocalCertificateIdentity>
>()("t3/localCertificate") {}

const der = (tag: number, ...parts: ReadonlyArray<Uint8Array>): Buffer => {
  const content = Buffer.concat(parts);
  const length =
    content.length < 0x80
      ? [content.length]
      : content.length < 0x100
        ? [0x81, content.length]
        : [0x82, content.length >> 8, content.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), content]);
};
const SEQUENCE = 0x30;
const ECDSA_WITH_SHA256 = der(
  SEQUENCE,
  der(0x06, Buffer.from([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])),
);
const COMMON_NAME = Buffer.from([0x55, 0x04, 0x03]);

/** SHA-256 of the public key, so a certificate reissued for the same key keeps its fingerprint. */
const publicKeyFingerprint = (publicKey: NodeCrypto.KeyObject): string =>
  NodeCrypto.createHash("sha256")
    .update(publicKey.export({ type: "spki", format: "der" }))
    .digest("base64url");

/**
 * Node can sign but not issue, so this writes the X.509 structure itself. Clients trust the key
 * alone, so the dates are fixed: a host with a wrong clock still gets a working certificate.
 */
const createIdentity = (): typeof LocalCertificateIdentity.Type => {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const serial = NodeCrypto.randomBytes(16);
  // A DER integer is signed and has no leading zero byte.
  serial[0] = (serial[0]! & 0x7f) | 0x40;
  const name = der(
    SEQUENCE,
    der(0x31, der(SEQUENCE, der(0x06, COMMON_NAME), der(0x0c, Buffer.from("Sled Code")))),
  );
  const body = der(
    SEQUENCE,
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, serial),
    ECDSA_WITH_SHA256,
    name,
    der(
      SEQUENCE,
      der(0x17, Buffer.from("200101000000Z")),
      der(0x18, Buffer.from("99991231235959Z")),
    ),
    name,
    publicKey.export({ type: "spki", format: "der" }),
  );
  const certificate = der(
    SEQUENCE,
    body,
    ECDSA_WITH_SHA256,
    der(0x03, Buffer.from([0]), NodeCrypto.sign("sha256", body, privateKey)),
  );
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    certificate: new NodeCrypto.X509Certificate(certificate).toString(),
  };
};

const withFingerprint = (
  identity: typeof LocalCertificateIdentity.Type,
): LocalCertificateIdentity => ({
  ...identity,
  fingerprint: publicKeyFingerprint(new NodeCrypto.X509Certificate(identity.certificate).publicKey),
});

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const load = secrets.get(SECRET_NAME).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (bytes) => Effect.asSome(decodeIdentity(new TextDecoder().decode(bytes))),
      }),
    ),
  );
  const stored = yield* load;
  if (Option.isSome(stored)) return withFingerprint(stored.value);
  const created = yield* Effect.try({
    try: createIdentity,
    catch: (cause) => new LocalCertificateCreateError({ cause }),
  });
  yield* secrets
    .create(SECRET_NAME, new TextEncoder().encode(yield* encodeIdentity(created)))
    .pipe(Effect.catchIf(ServerSecretStore.isSecretAlreadyExistsError, () => Effect.void));
  // Another process may have created it first; the stored one is the one clients will see again.
  return withFingerprint(Option.getOrElse(yield* load, () => created));
}).pipe(
  Effect.asSome,
  Effect.catchCause((cause) =>
    Effect.logWarning("Local HTTPS is off: its certificate could not be loaded.", { cause }).pipe(
      Effect.as(Option.none<LocalCertificateIdentity>()),
    ),
  ),
);

export const layer = Layer.effect(LocalCertificate, make);

export const layerNone = Layer.succeed(LocalCertificate, Option.none());
