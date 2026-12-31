import { type AttachmentPickerOptions, type PickedAttachment, T3UIKit } from "app-t3uikit";
import { OPENBOT_MAX_FILE_BYTES } from "@t3tools/contracts/openbotFiles";
import { msg } from "gt-i18n";

import { m } from "../../i18n/messages.ts";
import { pathToFileUri, sledKit } from "./sledKit.ts";

let picker: T3UIKit | undefined;
export const uikit = () => (picker ??= new T3UIKit());

/** One pick that keeps its own bytes: the bot screens shrink photos themselves when asked to. */
export const singlePick = (includeVideos: boolean): AttachmentPickerOptions => ({
  selectionLimit: 1,
  includeVideos,
  maxImageBytes: OPENBOT_MAX_FILE_BYTES,
  maxImageEdge: 0,
  imageMimeTypes: [
    "image/jpeg",
    "image/png",
    "image/heic",
    "image/heif",
    "image/gif",
    "image/webp",
    "image/svg+xml",
  ],
  maxVideoBytes: OPENBOT_MAX_FILE_BYTES,
  shutterLabel: m(msg("Take Photo")),
  recordingLabel: m(msg("Recording video")),
  startVideoLabel: m(msg("Record video")),
  stopVideoLabel: m(msg("Stop recording video")),
});

export const pickedUri = (picked: PickedAttachment): string =>
  pathToFileUri(`${sledKit().cacheDirectory()}/t3code/${picked.path}`);
