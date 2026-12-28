import { APPS_AND_LOGINS } from "@t3tools/client-runtime/connected-apps";
import { SAVED_LOGIN_KINDS } from "@t3tools/client-runtime/saved-logins";
import { msg } from "gt-i18n";
import { useNavigation } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { AppsRoutes } from "../../routes.ts";
import {
  filterGroup,
  filterMenu,
  type HeaderMenu,
  NavigationBar,
} from "../../ui/NavigationBar.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { Note, SettingsPage } from "../settings/controls.tsx";
import {
  chooseSettingsTarget,
  type SettingsTarget,
  useSettingsTarget,
} from "../settings/EnvironmentPicker.tsx";
import { useAppsPanel } from "./AppsPanel.tsx";
import { DevicesPanel } from "./DevicesPanel.tsx";
import { PasswordsPanel } from "./PasswordsPanel.tsx";
import { useSavedLogins } from "./useSavedLogins.ts";

type Tab = "apps" | "passwords" | "devices";
const KINDS = [
  { kind: "login", icon: "globe" },
  { kind: "apiKey", icon: "key" },
  { kind: "card", icon: "creditcard" },
  { kind: "contact", icon: "person" },
] as const;

/** Everything agents sign in with, and the machines that share it. */
export function AppsScreen() {
  const m = useMessages();
  const { targets, target } = useSettingsTarget();
  if (target !== null) {
    return <Page key={target.environmentId} target={target} targets={targets} />;
  }
  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar title={{ text: m(APPS_AND_LOGINS) }} railCompose />
      <SettingsPage>
        <Note>
          {m(msg("Your apps and passwords live on your machines. Connect one to see them."))}
        </Note>
      </SettingsPage>
    </View>
  );
}

function Page({
  target,
  targets,
}: {
  readonly target: SettingsTarget;
  readonly targets: ReadonlyArray<SettingsTarget>;
}) {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<AppsRoutes>>();
  const { environmentId } = target;
  const { connectedApps, machineSync } = target.serverConfig.environment.capabilities;
  const [tab, setTab] = useState<Tab>("apps");
  const [query, setQuery] = useState("");
  const access = useSavedLogins(environmentId);
  const apps = useAppsPanel({ environmentId, enabled: connectedApps === true, query });

  const kinds = KINDS.filter(({ kind }) =>
    kind === "apiKey" ? access.canWriteKeys : access.canWriteVault,
  );
  const menus: ReadonlyArray<HeaderMenu> =
    tab === "passwords" && kinds.length > 0
      ? [
          {
            id: "new",
            title: m(msg({ context: "adds a password, key or card" })`New`),
            icon: "plus",
            items: kinds.map(({ kind, icon }) => ({
              id: kind,
              title: m(SAVED_LOGIN_KINDS[kind].one),
              icon,
              onPress: () =>
                navigation.navigate("SavedLogin", {
                  environmentId,
                  kind,
                  id: null,
                  name: m(SAVED_LOGIN_KINDS[kind].add),
                }),
            })),
          },
        ]
      : tab === "apps"
        ? apps.menus
        : [];
  const outdated = tab === "apps" ? connectedApps !== true : tab === "devices" && !machineSync;

  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar
        title={{ text: m(APPS_AND_LOGINS) }}
        railCompose
        menus={menus}
        search={{
          placeholder: tab === "passwords" ? m(msg("Search passwords")) : m(msg("Search apps")),
          debounceMs: 180,
          onChange: (text) => {
            setQuery(text.trim());
            if (tab === "devices" && text.trim() !== "") setTab("apps");
          },
        }}
        {...(targets.length < 2
          ? {}
          : {
              filters: filterMenu([
                filterGroup(
                  m(msg("Machine")),
                  targets.map(({ environmentId: value, label }) => ({ value, label })),
                  environmentId,
                  chooseSettingsTarget,
                ),
              ]),
            })}
      />
      <SettingsPage>
        <SegmentedControl<Tab>
          options={[
            { value: "apps", label: m(msg("Apps")) },
            { value: "passwords", label: m(msg("Passwords")) },
            { value: "devices", label: m(msg("Devices")) },
          ]}
          selected={tab}
          onSelect={setTab}
        />
        {outdated ? (
          <Note>{m(msg`Update Sled Code on ${{ machine: target.label }} to use this.`)}</Note>
        ) : tab === "apps" ? (
          apps.content
        ) : tab === "passwords" ? (
          <PasswordsPanel
            environmentId={environmentId}
            access={access}
            query={query}
            providers={target.serverConfig.settings.secretProviders}
          />
        ) : (
          <DevicesPanel environmentId={environmentId} />
        )}
      </SettingsPage>
    </View>
  );
}
