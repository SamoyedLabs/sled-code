import { createNotificationProjectIcons } from "@t3tools/client-runtime/state/notification-project-icons";
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";
import * as Notifications from "expo-notifications";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { readProjectChipImage } from "../../native/ProjectChipIconImages";
import { projectFaviconUrlAtom } from "../../state/assets";
import { appAtomRegistry } from "../../state/atom-registry";
import { projectGroupingModeAtom } from "../../state/preferences";
import { environmentProjects } from "../../state/projects";

const notificationProjectIcons = createNotificationProjectIcons({
  projectsAtom: environmentProjects.projectsAtom,
  projectGroupingModeAtom,
  favicon: (read, project) => {
    const uri = read(
      projectFaviconUrlAtom({
        environmentId: project.environmentId,
        cwd: project.workspaceRoot,
        faviconPath: project.faviconPath,
      }),
    );
    if (uri === null) return null;
    // The extension draws icons on white.
    const image = readProjectChipImage(read, { kind: "favicon", uri }, "light");
    return image?.split(";base64,")[1];
  },
});

function iconFolder(): Directory | null {
  const appGroup: unknown = Constants.expoConfig?.extra?.notificationAppGroup;
  const container =
    Platform.OS === "ios" && typeof appGroup === "string"
      ? Paths.appleSharedContainers[appGroup]
      : undefined;
  return container ? new Directory(container, "project-icons") : null;
}

/** Keeps the icons that notifications show up to date while the app may send any. */
export function NotificationProjectIcons() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes project icons to the notification extension's folder
  useEffect(() => {
    const folder = iconFolder();
    if (!folder) return;
    let stop: (() => void) | null = null;
    let unmounted = false;
    const start = async () => {
      if (stop || !(await Notifications.getPermissionsAsync()).granted || stop || unmounted) return;
      folder.create({ idempotent: true, intermediates: true });
      stop = notificationProjectIcons.keepWritten(appAtomRegistry, (name, contents) =>
        new File(folder, name).write(contents),
      );
    };
    void start();
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void start();
    });
    return () => {
      unmounted = true;
      appState.remove();
      stop?.();
    };
  }, []);
  return null;
}
