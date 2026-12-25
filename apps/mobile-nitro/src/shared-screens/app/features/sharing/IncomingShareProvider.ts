import { useSyncExternalStore } from "react";
import { COMPOSER_ATTACHMENT_DIRECTORY } from "mobile:lib/composerAttachmentFiles";
import { IncomingShareInbox } from "mobile:features/sharing/incoming-share-inbox";
import type { IncomingShareDraft } from "mobile:features/sharing/incoming-share-model";
import {
  loadIncomingShareDrafts,
  removeIncomingShareDraft,
  writeIncomingShareDraft,
} from "mobile:features/sharing/incoming-share-storage";

import type { ParsedIncomingShare } from "../../../../features/sharing/incomingShareModel.ts";
import { randomUUID } from "../../../../platform/native.ts";
import { fileUriToPath, pathToFileUri, sledKit } from "../../../host/sledKit.ts";

const unused = () => {
  throw new Error("Shares reach the Bots inbox through addBotShare.");
};

/** Shares waiting for a bot conversation. Nitro hands every other share to a chat right away. */
export const incomingShareInbox = new IncomingShareInbox({
  loadDrafts: loadIncomingShareDrafts,
  writeDraft: writeIncomingShareDraft,
  removeDraft: removeIncomingShareDraft,
  getPayloads: () => [],
  clearPayloads: () => {},
  buildDraft: unused,
  idForPayloads: unused,
  now: () => new Date().toISOString(),
});

let drafts: ReadonlyArray<IncomingShareDraft> | null = null;
const listeners = new Set<() => void>();

export function publishIncomingShares(next: ReadonlyArray<IncomingShareDraft>): void {
  drafts = next;
  for (const listener of listeners) listener();
}

const refresh = async () =>
  publishIncomingShares(await incomingShareInbox.refresh({ ingestNative: false }));

/** Copies the shared files into the app and keeps the share until a bot conversation sends it. */
export async function addBotShare(share: ParsedIncomingShare): Promise<void> {
  const kit = sledKit();
  const attachments = await Promise.all(
    share.files.map(async ({ uri, name, mimeType }) => {
      const id = randomUUID();
      const path = `${kit.documentDirectory()}/${COMPOSER_ATTACHMENT_DIRECTORY}/${id}-${name}`;
      await kit.copyFile(fileUriToPath(uri), path);
      return {
        id,
        type: "file" as const,
        name,
        mimeType,
        sizeBytes: kit.fileInfo(path).size,
        fileUri: pathToFileUri(path),
      };
    }),
  );
  await writeIncomingShareDraft({
    schemaVersion: 1,
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    text: share.text,
    attachments,
    warnings: [],
  });
  await refresh();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (drafts === null) void refresh().catch(() => publishIncomingShares([]));
  return () => {
    listeners.delete(listener);
  };
}

export function useIncomingShare() {
  const current = useSyncExternalStore(subscribe, () => drafts);
  return { pendingShare: current?.[0] ?? null };
}
