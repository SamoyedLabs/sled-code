import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { IncomingSharePayload } from "app-t3platform";

export interface SharedFile {
  readonly uri: string;
  readonly name: string;
  readonly mimeType: string;
}

export interface ParsedIncomingShare {
  readonly fingerprint: string;
  readonly text: string;
  readonly fileURLs: ReadonlyArray<string>;
  /** `fileURLs` with what the sharing app said about each. */
  readonly files: ReadonlyArray<SharedFile>;
  /** Files over the attachment limit, which native code did not keep. */
  readonly oversizedNames: ReadonlyArray<string>;
  readonly allFileURIs: ReadonlyArray<string>;
}

/** Deduplicated text & URL payloads joined by blank lines, matching apps/mobile's sharedText. */
export function sharedTextFromPayloads(payloads: ReadonlyArray<IncomingSharePayload>): string {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const payload of payloads) {
    if (payload.shareType !== "text" && payload.shareType !== "url") continue;
    const value = payload.value.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    values.push(value);
  }
  return values.join("\n\n");
}

/** Stable fingerprint across retries so an interrupted ingest never duplicates a share. */
export function incomingShareFingerprint(payloads: ReadonlyArray<IncomingSharePayload>): string {
  return JSON.stringify(
    payloads.map((payload) => ({
      shareType: payload.shareType,
      mimeType: payload.mimeType,
      value: payload.value,
      originalName: payload.originalName,
    })),
  );
}

export function parseIncomingSharePayloads(
  payloads: ReadonlyArray<IncomingSharePayload>,
): ParsedIncomingShare | null {
  if (payloads.length === 0) return null;
  const text = sharedTextFromPayloads(payloads);
  const allFiles: SharedFile[] = [];
  const oversizedNames: string[] = [];
  for (const payload of payloads) {
    if (payload.shareType === "too-large") {
      oversizedNames.push(payload.originalName);
    } else if (
      payload.shareType === "image" ||
      payload.shareType === "video" ||
      payload.shareType === "audio" ||
      payload.shareType === "file"
    ) {
      const uri = payload.value.trim();
      if (!uri) continue;
      const name = payload.originalName || uri.slice(uri.lastIndexOf("/") + 1);
      allFiles.push({ uri, name, mimeType: payload.mimeType || "application/octet-stream" });
    }
  }
  if (!text && allFiles.length === 0 && oversizedNames.length === 0) return null;
  const files = allFiles.slice(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS + 1);
  return {
    fingerprint: incomingShareFingerprint(payloads),
    text,
    fileURLs: files.map((file) => file.uri),
    files,
    oversizedNames,
    allFileURIs: allFiles.map((file) => file.uri),
  };
}

/** Appends shared text to an existing draft without clobbering what the user already typed. */
export function mergeSharedText(existing: string, shared: string): string {
  const cleanShared = shared.trim();
  if (!cleanShared) return existing;
  const cleanExisting = existing.trimEnd();
  if (!cleanExisting) return cleanShared;
  return `${cleanExisting}\n\n${cleanShared}`;
}
