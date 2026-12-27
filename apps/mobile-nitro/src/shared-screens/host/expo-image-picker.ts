import type { AttachmentPickResult } from "app-t3uikit";

import { cameraPermission, requestCameraPermission } from "../../ui/QrScanner.tsx";
import { pickedUri, singlePick, uikit } from "./filePicker.ts";

function toResult({ attachments, failedNames }: AttachmentPickResult) {
  if (attachments.length === 0 && failedNames.length > 0)
    throw new Error(`Could not read ${failedNames.join(", ")}.`);
  return {
    canceled: attachments.length === 0,
    assets: attachments.map((picked) => ({
      uri: pickedUri(picked),
      fileName: picked.name,
      mimeType: picked.mimeType,
      type: picked.kind === "video" ? ("video" as const) : ("image" as const),
    })),
  };
}

type PickOptions = { readonly mediaTypes?: ReadonlyArray<"images" | "videos"> };

export const requestCameraPermissionsAsync = async () => ({
  granted: cameraPermission() === "granted" || (await requestCameraPermission()),
});
export const launchCameraAsync = async (options?: PickOptions) =>
  toResult(await uikit().takePhoto(singlePick(options?.mediaTypes?.includes("videos") === true)));
export const launchImageLibraryAsync = async (options?: PickOptions) =>
  toResult(await uikit().pickMedia(singlePick(options?.mediaTypes?.includes("videos") === true)));
