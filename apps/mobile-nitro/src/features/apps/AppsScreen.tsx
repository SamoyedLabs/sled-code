import { APPS_AND_LOGINS } from "@t3tools/client-runtime/connected-apps";
import { msg } from "gt-i18n";
import { View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { filterGroup, filterMenu, NavigationBar } from "../../ui/NavigationBar.tsx";
import { Note, SettingsPage } from "../settings/controls.tsx";
import { chooseSettingsTarget, useSettingsTarget } from "../settings/EnvironmentPicker.tsx";
import { ConnectedAppsSection } from "./ConnectedAppsSection.tsx";
import { MachineSyncSections } from "./MachineSyncSections.tsx";

/** Everything agents sign in with: connected apps, saved keys, and the machines that share them. */
export function AppsScreen() {
  const m = useMessages();
  const { targets, target } = useSettingsTarget();
  const { connectedApps, machineSync } = target?.serverConfig.environment.capabilities ?? {};
  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar
        title={{ text: m(APPS_AND_LOGINS) }}
        railCompose
        {...(target === null || targets.length < 2
          ? {}
          : {
              filters: filterMenu([
                filterGroup(
                  m(msg("Machine")),
                  targets.map(({ environmentId, label }) => ({ value: environmentId, label })),
                  target.environmentId,
                  chooseSettingsTarget,
                ),
              ]),
            })}
      />
      {target === null ? (
        <SettingsPage>
          <Note>
            {m(msg("Your apps and logins live on your machines. Connect one to see them."))}
          </Note>
        </SettingsPage>
      ) : (
        <SettingsPage key={target.environmentId}>
          {connectedApps === true ? (
            <ConnectedAppsSection environmentId={target.environmentId} />
          ) : (
            <Note>
              {m(
                msg`Update Sled Code on ${{ machine: target.label }} to use connected apps there.`,
              )}
            </Note>
          )}
          {machineSync === true ? (
            <MachineSyncSections environmentId={target.environmentId} />
          ) : null}
        </SettingsPage>
      )}
    </View>
  );
}
