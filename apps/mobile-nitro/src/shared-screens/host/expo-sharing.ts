import { fileUriToPath, sledKit } from "./sledKit.ts";

export const isAvailableAsync = async (): Promise<boolean> => true;

export async function shareAsync(
  uri: string,
  _options?: { readonly mimeType?: string; readonly dialogTitle?: string },
): Promise<void> {
  await sledKit().shareFiles([fileUriToPath(uri)]);
}
