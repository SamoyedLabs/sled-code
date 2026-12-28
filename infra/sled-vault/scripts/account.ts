// oxlint-disable effecttsgo/global-fetch -- Standalone operator CLI, before the app runtime exists.
// Bitwarden's account format, which its command-line app cannot create.
import * as NodeCrypto from "node:crypto";

const KDF_ITERATIONS = 600_000;

const encrypt = (data: Buffer, encryptionKey: Buffer, macKey: Buffer) => {
  const iv = NodeCrypto.randomBytes(16);
  const cipher = NodeCrypto.createCipheriv("aes-256-cbc", encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  const mac = NodeCrypto.createHmac("sha256", macKey).update(iv).update(encrypted).digest("base64");
  return `2.${iv.toString("base64")}|${encrypted.toString("base64")}|${mac}`;
};

function passwordHash(email: string, password: string) {
  const masterKey = NodeCrypto.pbkdf2Sync(password, email, KDF_ITERATIONS, 32, "sha256");
  const hash = NodeCrypto.pbkdf2Sync(masterKey, password, 1, 32, "sha256").toString("base64");
  return { masterKey, hash };
}

async function send(url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${new URL(url).pathname}: HTTP ${response.status} ${text.slice(0, 200)}`);
  }
  return text;
}

/** The vault keeps only a hash of the password and keys encrypted with it. */
export async function createAccount(input: {
  readonly url: string;
  readonly setupKey: string;
  readonly email: string;
  readonly password: string;
}) {
  const { masterKey, hash } = passwordHash(input.email, input.password);
  // One block of HKDF-Expand.
  const stretch = (purpose: string) =>
    NodeCrypto.createHmac("sha256", masterKey).update(`${purpose}\u0001`).digest();
  const userKey = NodeCrypto.randomBytes(64);
  const pair = NodeCrypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  await send(`${input.url}/api/accounts/register`, {
    method: "POST",
    headers: {
      origin: input.url,
      "content-type": "application/json",
      "x-sled-setup-key": input.setupKey,
    },
    body: JSON.stringify({
      email: input.email,
      name: "Agents",
      masterPasswordHash: hash,
      key: encrypt(userKey, stretch("enc"), stretch("mac")),
      kdf: 0,
      kdfIterations: KDF_ITERATIONS,
      keys: {
        publicKey: pair.publicKey.toString("base64"),
        encryptedPrivateKey: encrypt(
          pair.privateKey,
          userKey.subarray(0, 32),
          userKey.subarray(32),
        ),
      },
    }),
  });
}

/** Replaces everything in the vault, accounts included, with a backup's contents. */
export async function restoreBackup(input: {
  readonly url: string;
  readonly email: string;
  readonly password: string;
  readonly archive: Uint8Array<ArrayBuffer>;
}) {
  const { hash } = passwordHash(input.email, input.password);
  const session: unknown = JSON.parse(
    await send(`${input.url}/identity/connect/token`, {
      method: "POST",
      headers: { origin: input.url, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "password",
        username: input.email,
        password: hash,
        scope: "api offline_access",
        client_id: "cli",
        deviceType: "8",
        deviceIdentifier: NodeCrypto.randomUUID(),
        deviceName: "sled-vault setup",
      }),
    }),
  );
  if (typeof session !== "object" || session === null || !("access_token" in session)) {
    throw new Error("The new vault did not sign in.");
  }
  const form = new FormData();
  form.set("masterPasswordHash", hash);
  form.set("replaceExisting", "1");
  // The daily backup adds the files after NodeWarden computed its checksum.
  form.set("allowChecksumMismatch", "1");
  form.set("file", new Blob([input.archive], { type: "application/zip" }), "backup.zip");
  await send(`${input.url}/api/admin/backup/import`, {
    method: "POST",
    headers: { origin: input.url, authorization: `Bearer ${String(session.access_token)}` },
    body: form,
  });
}
