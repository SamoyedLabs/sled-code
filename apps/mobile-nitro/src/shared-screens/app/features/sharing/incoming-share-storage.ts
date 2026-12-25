import {
  decodeIncomingShareDraft,
  type IncomingShareDraft,
} from "mobile:features/sharing/incoming-share-model";
import { resolveOwnedComposerAttachmentFileUri } from "mobile:lib/composerAttachmentFiles";

import { toArrayBuffer } from "../../../../platform/native.ts";
import { fileUriToPath, pathToFileUri, sledKit } from "../../../host/sledKit.ts";

const directory = () => `${sledKit().documentDirectory()}/incoming-shares`;
const draftPath = (shareId: string) => `${directory()}/${encodeURIComponent(shareId)}.json`;

async function readDraft(path: string): Promise<IncomingShareDraft> {
  return decodeIncomingShareDraft(
    JSON.parse(new TextDecoder().decode(await sledKit().readFile(path))),
  );
}

export async function loadIncomingShareDrafts(): Promise<ReadonlyArray<IncomingShareDraft>> {
  const drafts: IncomingShareDraft[] = [];
  for (const name of sledKit().listDirectory(directory())) {
    if (!name.endsWith(".json")) continue;
    try {
      drafts.push(await readDraft(`${directory()}/${name}`));
    } catch (cause) {
      console.warn("[incoming-share] ignored invalid persisted share", cause);
    }
  }
  return drafts;
}

export const writeIncomingShareDraft = (draft: IncomingShareDraft): Promise<void> =>
  sledKit().writeFile(
    draftPath(draft.id),
    toArrayBuffer(new TextEncoder().encode(JSON.stringify(draft))),
  );

export async function removeIncomingShareDraft(shareId: string): Promise<void> {
  const draft = await readDraft(draftPath(shareId)).catch(() => null);
  sledKit().deleteFile(draftPath(shareId));
  const documents = pathToFileUri(sledKit().documentDirectory());
  for (const { fileUri } of draft?.attachments ?? []) {
    const owned = fileUri && resolveOwnedComposerAttachmentFileUri(fileUri, documents);
    if (owned) sledKit().deleteFile(fileUriToPath(owned));
  }
}
