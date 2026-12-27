import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";

import { randomUUID, t3Platform, toArrayBuffer } from "../../platform/native.ts";
import { sledKit } from "./sledKit.ts";

export { randomUUID };

export const CryptoDigestAlgorithm = {
  SHA1: "SHA-1",
  SHA256: "SHA-256",
  SHA512: "SHA-512",
} as const;
export type CryptoDigestAlgorithm =
  (typeof CryptoDigestAlgorithm)[keyof typeof CryptoDigestAlgorithm];

export const getRandomBytes = (length: number): Uint8Array<ArrayBuffer> =>
  new Uint8Array(t3Platform().randomBytes(length));

export const digest = async (
  algorithm: CryptoDigestAlgorithm,
  data: Uint8Array,
): Promise<ArrayBuffer> => t3Platform().digest(algorithm, toArrayBuffer(data));

export async function digestStringAsync(
  algorithm: CryptoDigestAlgorithm,
  text: string,
): Promise<string> {
  const bytes = new Uint8Array(await digest(algorithm, new TextEncoder().encode(text)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const AESKeySize = { AES256: 256 } as const;

const fromBase64 = (text: string) => Result.getOrThrow(Base64.decode(text));

export class AESEncryptionKey {
  readonly bytes: Uint8Array;

  private constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  static async import(encoded: string, _encoding: "base64"): Promise<AESEncryptionKey> {
    return new AESEncryptionKey(fromBase64(encoded));
  }
  static async generate(size: number = AESKeySize.AES256): Promise<AESEncryptionKey> {
    return new AESEncryptionKey(getRandomBytes(size / 8));
  }
  async encoded(_encoding: "base64"): Promise<string> {
    return Base64.encode(this.bytes);
  }
}

export class AESSealedData {
  readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  static fromCombined(combined: string): AESSealedData {
    return new AESSealedData(fromBase64(combined));
  }
  async combined(_encoding: "base64"): Promise<string> {
    return Base64.encode(this.bytes);
  }
}

export async function aesEncryptAsync(
  clear: Uint8Array,
  key: AESEncryptionKey,
  options: { readonly additionalData: Uint8Array },
): Promise<AESSealedData> {
  return new AESSealedData(
    new Uint8Array(
      sledKit().sealAes(
        toArrayBuffer(key.bytes),
        toArrayBuffer(clear),
        toArrayBuffer(options.additionalData),
      ),
    ),
  );
}

export async function aesDecryptAsync(
  sealed: AESSealedData,
  key: AESEncryptionKey,
  options: { readonly additionalData: Uint8Array; readonly output?: "bytes" },
): Promise<Uint8Array> {
  return new Uint8Array(
    sledKit().openAes(
      toArrayBuffer(key.bytes),
      toArrayBuffer(sealed.bytes),
      toArrayBuffer(options.additionalData),
    ),
  );
}
