import { createNotificationProjectIcons } from "@t3tools/client-runtime/state/notification-project-icons";
import * as Base64 from "effect/encoding/Base64";
import * as Atom from "effect/reactivity/Atom";
import { Platform } from "nitro-ui-core";

import { onAppStateChange } from "../../platform/deviceSignals.ts";
import { t3Platform } from "../../platform/native.ts";
import { preferencesAtom } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentProjects } from "../../state/threads.ts";
import { readProjectFavicon } from "../../ui/ProjectFavicon.tsx";
import { readNotificationPermission } from "./pushRegistration.ts";

const notificationProjectIcons = createNotificationProjectIcons({
  projectsAtom: environmentProjects.projectsAtom,
  projectGroupingModeAtom: Atom.make((get) => get(preferencesAtom).projectGroupingMode),
  favicon: (read, project) => {
    const bytes = readProjectFavicon(read, {
      environmentId: project.environmentId,
      cwd: project.workspaceRoot,
      faviconPath: project.faviconPath || null,
      scheme: "light",
    });
    return bytes && Base64.encode(new Uint8Array(bytes));
  },
});

/** Keeps the icons that notifications show up to date while the app may send any. */
export function installNotificationProjectIcons(): () => void {
  if (Platform.OS !== "ios") return () => {};
  let stop: (() => void) | null = null;
  let uninstalled = false;
  const start = async () => {
    if (stop || (await readNotificationPermission()) !== "granted" || stop || uninstalled) return;
    stop = notificationProjectIcons.keepWritten(appAtomRegistry, (name, contents) => {
      void t3Platform().writeAppGroupFile(`project-icons/${name}`, contents);
    });
  };
  void start();
  const stopAppState = onAppStateChange((state) => {
    if (state === "active") void start();
  });
  return () => {
    uninstalled = true;
    stopAppState();
    stop?.();
  };
}
