import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ConnectedAppOffer } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { AppsRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { useTheme } from "../../ui/theme.ts";
import { Note, SettingsPage } from "../settings/controls.tsx";
import { ConnectedAppRow } from "./ConnectedAppRow.tsx";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction.ts";

/** Search over every app that can be added. */
export function AddConnectedAppScreen() {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<AppsRoutes>>();
  const { environmentId } = useRoute().params as AppsRoutes["AddConnectedApp"];
  const [query, setQuery] = useState("");
  const result = useAtomValue(
    serverEnvironment.connectedAppsSearch({ environmentId, input: { query } }),
  );
  const found = AsyncResult.getOrElse(result, () => null);
  // The last matches stay up while the next ones load.
  const [shown, setShown] = useState(found);
  if (found !== null && found !== shown) setShown(found);
  const { busy, error, run } = useConnectedAppsAction();
  const [adding, setAdding] = useState<string | null>(null);
  const more = shown === null ? 0 : shown.total - shown.apps.length;

  const add = async ({ id, name }: ConnectedAppOffer) => {
    setAdding(id);
    const added = await run(() =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.addConnectedApp,
        { environmentId, input: { id } },
        QUIET,
      ),
    );
    setAdding(null);
    if (added !== null) {
      navigation.replace("ConnectedApp", { environmentId, app: added.value.app, name });
    }
  };

  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar
        itemStyle="standard"
        search={{
          debounceMs: 180,
          placeholder: m(msg("Search apps")),
          onChange: (text) => setQuery(text.trim()),
        }}
      />
      <SettingsPage lazy gap={0}>
        {error === null ? null : (
          <Note key="error" tone="danger">
            {error}
          </Note>
        )}
        {shown === null ? (
          <Note key="loading">
            {AsyncResult.isFailure(result)
              ? m(msg("Your apps didn’t answer. Try again in a moment."))
              : m(msg("Loading apps…"))}
          </Note>
        ) : shown.apps.length === 0 ? (
          <Note key="empty">{m(msg("No app matches this search."))}</Note>
        ) : (
          shown.apps.map((app) => (
            <ConnectedAppRow
              key={app.id}
              icon={app.icon}
              name={app.name}
              detail={app.added ? m(msg("Added")) : app.description}
              trailing={
                adding === app.id ? (
                  <ActivityIndicator />
                ) : (
                  <Icon
                    name={app.added ? "checkmark" : "plus"}
                    size={17}
                    color={app.added ? theme.muted : theme.primaryText}
                  />
                )
              }
              onPress={app.added || busy ? undefined : () => void add(app)}
            />
          ))
        )}
        {more > 0 ? (
          <Note key="more">
            {m(msg`${{ count: more.toLocaleString() }} more. Search to find them.`)}
          </Note>
        ) : null}
      </SettingsPage>
    </View>
  );
}
