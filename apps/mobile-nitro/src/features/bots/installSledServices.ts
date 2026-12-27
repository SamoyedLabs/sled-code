import {
  installMobileAppLock,
  whenMobileAppUnlocked,
} from "mobile:features/app-lock/appLockRuntime";
import { installBotQuickActions } from "mobile:features/shortcuts/botQuickActionsRuntime";

import { type AppLink, parseAppLink } from "../../navigation/appLinks.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { installSharedScreenGlobals } from "../../shared-screens/host/globals.ts";

/** Holds a notification's or quick action's destination until App Lock opens. */
export const openWhenUnlocked = (link: AppLink) => whenMobileAppUnlocked(() => openAppLink(link));

/** The app-lifetime services apps/mobile starts for App Lock and Bots. */
export function installSledServices(): () => void {
  installSharedScreenGlobals();
  const stopLock = installMobileAppLock();
  const stopQuickActions = installBotQuickActions((href) => {
    const link = parseAppLink(href);
    if (link !== null) openWhenUnlocked(link);
  });
  return () => {
    stopLock();
    stopQuickActions();
  };
}
