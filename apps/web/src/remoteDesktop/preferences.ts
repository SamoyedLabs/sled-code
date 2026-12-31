import {
  defaultDesktopPreferences,
  DesktopPreferences,
} from "@t3tools/client-runtime/remote-desktop/preferences";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";

export const useDesktopPreferences = () =>
  useLocalStorage("sled:remote-desktop", defaultDesktopPreferences, DesktopPreferences);

/** A computer's last picture, as a data URL, and when it was taken. */
const Preview = Schema.NullOr(Schema.Struct({ picture: Schema.String, at: Schema.String }));
export const desktopPreviewKey = (environmentId: EnvironmentId) =>
  `sled:desktop-preview:${environmentId}`;

export const useDesktopPreview = (environmentId: EnvironmentId) =>
  useLocalStorage(desktopPreviewKey(environmentId), null, Preview);

const WIDTH = 1280;

/** Keeps what the video shows now, which is gone once its connection closes. */
export function saveDesktopPreview(environmentId: EnvironmentId, video: HTMLVideoElement) {
  if (!video.videoWidth) return;
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(WIDTH, video.videoWidth);
  canvas.height = Math.round((canvas.width * video.videoHeight) / video.videoWidth);
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  writeLocalStorageValue(
    desktopPreviewKey(environmentId),
    { picture: canvas.toDataURL("image/jpeg", 0.7), at: new Date().toISOString() },
    null,
    Preview,
  );
}
