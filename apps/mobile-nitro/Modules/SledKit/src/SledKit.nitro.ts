import { iOS, type HybridObject } from "nitro-core";

export * from "#nitro/SledKit";

export interface SledFileInfo {
  readonly exists: boolean;
  readonly isDirectory: boolean;
  readonly size: number;
}

export interface SledAwayState {
  /** Milliseconds since the app went to the background, or undefined when it did not go there. */
  readonly awayMs?: number;
  /** iOS locked the phone's protected data since the last read. */
  readonly phoneLocked: boolean;
}

/** Sled-only device services: files, encryption, app lock and haptics. */
@iOS({ language: "swift", implementation: { className: "HybridSledKit" } })
export declare class SledKit extends HybridObject {
  public constructor();

  /** Absolute paths, without a trailing slash. */
  documentDirectory(): string;
  cacheDirectory(): string;

  fileInfo(path: string): SledFileInfo;
  /** Names of the entries directly inside a directory; empty when it does not exist. */
  listDirectory(path: string): string[];
  /** Creates parent directories too. A no-op when the directory exists. */
  createDirectory(path: string): void;
  /** Deletes a file or a directory with its contents. A no-op when nothing is there. */
  deleteFile(path: string): void;
  /** Creates the destination's parent directories and replaces an existing file. */
  copyFile(from: string, to: string): Promise<void>;
  moveFile(from: string, to: string): Promise<void>;
  readFile(path: string): Promise<ArrayBuffer>;
  /** Reads up to `length` bytes from `offset`; fewer at the end of the file. */
  readFileRange(path: string, offset: number, length: number): Promise<ArrayBuffer>;
  readTextFileSync(path: string): string | undefined;
  /** Atomic; creates the parent directories. */
  writeFile(path: string, data: ArrayBuffer): Promise<void>;
  writeTextFileSync(path: string, text: string): void;
  appendFile(path: string, data: ArrayBuffer): Promise<void>;

  /**
   * Sends a file as the raw request body (`method` is `POST` or `PUT`). Resolves `{"status": number, "body": string}` as JSON.
   * `id` names the transfer for `cancelTransfer`, which rejects it with "Cancelled".
   */
  uploadFile(
    id: string,
    method: string,
    url: string,
    path: string,
    headers: Record<string, string>,
    onProgress: (sentBytes: number, totalBytes: number) => void,
  ): Promise<string>;
  /** Downloads to `path`, replacing it; rejects for a status outside 200-299. */
  downloadFile(
    id: string,
    url: string,
    path: string,
    headers: Record<string, string>,
    onProgress: (receivedBytes: number, totalBytes: number) => void,
  ): Promise<void>;
  cancelTransfer(id: string): void;

  /** AES-256-GCM. The result is nonce (12) + ciphertext + tag (16). */
  sealAes(key: ArrayBuffer, clear: ArrayBuffer, additionalData: ArrayBuffer): ArrayBuffer;
  /** Opens `sealAes` output; throws when the key, data or tag does not match. */
  openAes(key: ArrayBuffer, sealed: ArrayBuffer, additionalData: ArrayBuffer): ArrayBuffer;

  /**
   * Keychain items that never leave this device. `accessible` is `whenUnlocked` or
   * `afterFirstUnlock`; reads throw when the keychain cannot be read, and return undefined only
   * when the item does not exist.
   */
  getKeychainItem(service: string, key: string): string | undefined;
  setKeychainItem(service: string, key: string, value: string, accessible: string): void;
  removeKeychainItem(service: string, key: string): void;

  /** `light`, `medium`, `heavy`, `soft`, `rigid`, `selection`, `success`, `warning` or `error`. */
  haptic(style: string): void;

  /** Scales an image down and writes a JPEG; resolves `{"width","height","sizeBytes"}` as JSON. */
  resizeImage(from: string, to: string, maxEdge: number, quality: number): Promise<string>;
  /** The payloads of the QR codes in an image file. */
  readQrCodes(path: string): Promise<string[]>;

  /** The system share sheet for local files; resolves whether the user completed it. */
  shareFiles(paths: string[]): Promise<boolean>;
  /** ASWebAuthenticationSession. Resolves the callback URL, or undefined when cancelled. */
  openAuthSession(url: string, callbackScheme: string): Promise<string | undefined>;

  /** apps/mobile's SledAppLock module. */
  configureAppLock(enabled: boolean, watchPhoneLock: boolean): void;
  takeAppLockAway(): SledAwayState;
  derivePin(pin: string, saltHex: string, iterations: number): Promise<string>;
  /** "Face ID", "Touch ID", "device passcode", or undefined without a passcode. */
  deviceUnlockKind(): string | undefined;
  authenticate(reason: string): Promise<boolean>;
}
