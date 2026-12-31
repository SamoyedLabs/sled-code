import { createRemoteDesktopCommands } from "@t3tools/client-runtime/remote-desktop/commands";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { DesktopPreviews } from "app-t3uikit";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import { Platform } from "nitro-ui-core";
import { ImageLoader } from "nitro-ui-renderer/hybrids";

import { clearWhenEnvironmentRemoved } from "../connection/environmentOwnedData.ts";
import { connectionAtomRuntime } from "../connection/runtime.ts";
import { appAtomRegistry } from "./registry.ts";
import { preferencesAtom, savePreferences } from "./preferences.ts";

export const desktopCommands = createRemoteDesktopCommands(connectionAtomRuntime);

let previews: DesktopPreviews | undefined;
const nativePreviews = () => (previews ??= new DesktopPreviews());

export const desktopStill = (jpeg: string) =>
  new ImageLoader(async () => Uint8Array.from(Result.getOrThrow(Base64.decode(jpeg))).buffer);

/** The computer's last picture. */
export const desktopPreview = (environmentId: EnvironmentId) =>
  new ImageLoader(() => nativePreviews().load(environmentId), { allowCaching: true });

function saveOpened(environmentId: EnvironmentId, at: string | undefined) {
  const { remoteDesktop } = appAtomRegistry.get(preferencesAtom);
  const { [environmentId]: _, ...others } = remoteDesktop.opened ?? {};
  return savePreferences({
    remoteDesktop: { ...remoteDesktop, opened: at ? { ...others, [environmentId]: at } : others },
  });
}

export const desktopOpened = (environmentId: EnvironmentId) =>
  void saveOpened(environmentId, new Date().toISOString());

export function forgetDesktop(environmentId: EnvironmentId) {
  nativePreviews().remove(environmentId);
  return saveOpened(environmentId, undefined);
}

if (Platform.OS === "ios") clearWhenEnvironmentRemoved(forgetDesktop);
