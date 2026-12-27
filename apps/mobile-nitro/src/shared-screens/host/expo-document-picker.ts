import { pickedUri, singlePick, uikit } from "./filePicker.ts";

export interface DocumentPickerAsset {
  readonly uri: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
}

/** The callers check the picked file's type and size themselves, so `type` is not enforced here. */
export async function getDocumentAsync(_options?: {
  readonly multiple?: boolean;
  readonly copyToCacheDirectory?: boolean;
  readonly type?: string | ReadonlyArray<string>;
}): Promise<
  | { readonly canceled: false; readonly assets: ReadonlyArray<DocumentPickerAsset> }
  | { readonly canceled: true; readonly assets: null }
> {
  const { attachments, failedNames } = await uikit().pickDocuments(singlePick(true));
  if (attachments.length === 0) {
    if (failedNames.length > 0) throw new Error(`Could not read ${failedNames.join(", ")}.`);
    return { canceled: true, assets: null };
  }
  return {
    canceled: false,
    assets: attachments.map((picked) => ({
      uri: pickedUri(picked),
      name: picked.name,
      mimeType: picked.mimeType,
      size: picked.sizeBytes,
    })),
  };
}
