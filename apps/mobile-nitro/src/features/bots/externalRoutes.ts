import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { openAppLink } from "../../navigation/rootNavigation.ts";
import type { RootRoutes } from "../../routes.ts";
import { closeBots, openBots } from "./botsLayer.ts";

interface ThreadParams {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** Opens a route a shared screen names that its own stack does not hold. */
export function openExternalRoute(name: string, params?: object): void {
  switch (name) {
    case "Home":
      return closeBots();
    case "Thread": {
      const { environmentId, threadId } = params as ThreadParams;
      return openAppLink({ kind: "thread", environmentId, threadId });
    }
    case "Settings":
      return openAppLink({ kind: "settings", screen: { name: "Settings" } });
    case "SettingsEnvironmentNew":
      return openAppLink({ kind: "settings", screen: { name: "AddEnvironment" } });
    case "RemoteDesktop":
      return openAppLink({ kind: "desktop", ...(params as RootRoutes["DesktopStream"]) });
    default:
      return openBots(params === undefined ? { name } : { name, params });
  }
}
