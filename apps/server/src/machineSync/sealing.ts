// What leaves the machine: items encrypted with one sync key, and that key sealed to each machine
// that may read them. The relay in between only sees ciphertext.
import * as Aead from "effect/crypto/Aead";
import * as Kdf from "effect/crypto/Kdf";
import * as KeyAgreement from "effect/crypto/KeyAgreement";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const SEALING_INFO = new TextEncoder().encode("sled machine sync key v1");

const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const fromBase64 = (text: string) => new Uint8Array(Buffer.from(text, "base64"));
const join = (...parts: ReadonlyArray<Uint8Array>) => new Uint8Array(Buffer.concat(parts));

export const newSyncKey = Effect.flatMap(SecureRandom.SecureRandom, (random) =>
  random.randomBytes(KEY_BYTES),
);

/** An item's name on the relay: the same on every synced machine and meaningless without the key. */
export const itemId = Effect.fn("machineSync.itemId")(function* (syncKey: Uint8Array, key: string) {
  const mac = yield* Mac.Mac;
  const tag = yield* mac.sign(
    yield* Mac.key(Mac.hmacSha256, syncKey),
    new TextEncoder().encode(key),
  );
  return Buffer.from(tag).toString("hex");
});

const encrypt = Effect.fn("machineSync.encrypt")(function* (
  key: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
) {
  const aead = yield* Aead.Aead;
  const nonce = yield* (yield* SecureRandom.SecureRandom).randomBytes(NONCE_BYTES);
  const sealed = yield* aead.encrypt(yield* Aead.key(Aead.aes256Gcm, key), plaintext, {
    nonce,
    aad,
  });
  return join(nonce, sealed);
});
const decrypt = Effect.fn("machineSync.decrypt")(function* (
  key: Uint8Array,
  sealed: Uint8Array,
  aad: Uint8Array,
) {
  const aead = yield* Aead.Aead;
  return yield* aead.decrypt(yield* Aead.key(Aead.aes256Gcm, key), sealed.subarray(NONCE_BYTES), {
    nonce: sealed.subarray(0, NONCE_BYTES),
    aad,
  });
});

/** Bound to its id, so the relay cannot pass one item off as another. */
export const encryptItem = (syncKey: Uint8Array, id: string, plaintext: Uint8Array) =>
  Effect.map(encrypt(syncKey, plaintext, new TextEncoder().encode(id)), toBase64);
export const decryptItem = (syncKey: Uint8Array, id: string, data: string) =>
  decrypt(syncKey, fromBase64(data), new TextEncoder().encode(id));

export const newMachineKeyPair = Effect.gen(function* () {
  const agreement = yield* KeyAgreement.KeyAgreement;
  const pair = yield* agreement.generateKeyPair(KeyAgreement.x25519);
  return {
    privateKey: toBase64(yield* KeyAgreement.toBytes(pair.privateKey)),
    publicKey: toBase64(yield* KeyAgreement.toBytes(pair.publicKey)),
  };
});

const sealingKey = Effect.fn("machineSync.sealingKey")(function* (
  privateKey: KeyAgreement.PrivateKey<KeyAgreement.X25519>,
  publicKey: KeyAgreement.PublicKey<KeyAgreement.X25519>,
  salt: Uint8Array,
) {
  const agreement = yield* KeyAgreement.KeyAgreement;
  const kdf = yield* Kdf.Kdf;
  return yield* kdf.derive(
    Kdf.hkdfSha256,
    yield* agreement.deriveSharedSecret(privateKey, publicKey),
    { salt, length: KEY_BYTES, info: SEALING_INFO },
  );
});

/** Readable only by the machine whose public key this is. */
export const sealSyncKey = Effect.fn("machineSync.sealSyncKey")(function* (
  syncKey: Uint8Array,
  machinePublicKey: string,
) {
  const agreement = yield* KeyAgreement.KeyAgreement;
  const sender = yield* agreement.generateKeyPair(KeyAgreement.x25519);
  const senderPublic = yield* KeyAgreement.toBytes(sender.publicKey);
  const recipientBytes = fromBase64(machinePublicKey);
  const recipient = yield* KeyAgreement.publicKey(KeyAgreement.x25519, recipientBytes);
  const salt = join(senderPublic, recipientBytes);
  const key = yield* sealingKey(sender.privateKey, recipient, salt);
  return toBase64(join(senderPublic, yield* encrypt(key, syncKey, salt)));
});

export const openSyncKey = Effect.fn("machineSync.openSyncKey")(function* (
  sealed: string,
  machine: { readonly privateKey: string; readonly publicKey: string },
) {
  const bytes = fromBase64(sealed);
  const senderPublic = bytes.subarray(0, KEY_BYTES);
  const salt = join(senderPublic, fromBase64(machine.publicKey));
  const key = yield* sealingKey(
    yield* KeyAgreement.privateKey(KeyAgreement.x25519, fromBase64(machine.privateKey)),
    yield* KeyAgreement.publicKey(KeyAgreement.x25519, senderPublic),
    salt,
  );
  return yield* decrypt(key, bytes.subarray(KEY_BYTES), salt);
});
