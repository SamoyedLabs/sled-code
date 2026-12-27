import { useAtomValue } from "@effect/atom-react";
import {
  CONNECTED_APPS_PURPOSE,
  connectedAppsView,
  connectedAppSummary,
} from "@t3tools/client-runtime/connected-apps";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ConnectedApp, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useNavigation } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";

import { useMessages } from "../../i18n/messages.ts";
import type { AppsRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ActionRow, Note, ToggleRow } from "../settings/controls.tsx";
import { ConnectedAppRow } from "./ConnectedAppRow.tsx";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction.ts";

/** The apps agents work with, such as Gmail and Linear, run by one of the user's machines. */
export function ConnectedAppsSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const result = useAtomValue(serverEnvironment.connectedApps({ environmentId, input: {} }));
  const canWrite = useAtomValue(
    serverEnvironment.setConnectedAppsEnabled.permissionAtom(environmentId),
  );
  const { busy, error, run } = useConnectedAppsAction();
  const status = AsyncResult.getOrElse(result, () => null);
  if (status === null) return null;
  const view = connectedAppsView(status, m);

  return (
    <>
      {view.usable ? <Apps environmentId={environmentId} canWrite={canWrite} /> : null}
      <GroupedSection
        {...(view.usable ? {} : { title: m(msg("Connected apps")) })}
        footer={view.usable ? view.detail : `${m(CONNECTED_APPS_PURPOSE)}\n\n${view.detail}`}
      >
        {view.on || view.canChange ? (
          <ToggleRow
            title={m(msg("Use connected apps"))}
            value={view.on}
            disabled={!canWrite || busy}
            onChange={(enabled) =>
              void run(() =>
                runAtomCommand(
                  appAtomRegistry,
                  serverEnvironment.setConnectedAppsEnabled,
                  { environmentId, input: { enabled } },
                  QUIET,
                ),
              )
            }
          />
        ) : null}
      </GroupedSection>
      {error === null ? null : <Note tone="danger">{error}</Note>}
    </>
  );
}

function Apps(props: { readonly environmentId: EnvironmentId; readonly canWrite: boolean }) {
  const { environmentId } = props;
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<AppsRoutes>>();
  const result = useAtomValue(serverEnvironment.connectedAppsList({ environmentId, input: {} }));
  const apps = AsyncResult.getOrElse(result, () => null)?.apps;
  const open = ({ id, name }: ConnectedApp) =>
    navigation.navigate("ConnectedApp", { environmentId, app: id, name });
  return (
    <GroupedSection title={m(msg("Connected apps"))} footer={m(CONNECTED_APPS_PURPOSE)}>
      {apps === undefined ? (
        <GroupedRow
          title={
            AsyncResult.isFailure(result)
              ? m(msg("Your apps didn’t answer. Try again in a moment."))
              : m(msg("Loading your apps…"))
          }
        />
      ) : (
        apps.map((app) => {
          const summary = connectedAppSummary(app, m);
          return (
            <ConnectedAppRow
              key={app.id}
              icon={app.icon}
              name={app.name}
              detail={summary.text}
              warning={summary.waiting}
              trailing={<Icon name="chevron.right" size={16} color={theme.chevron} />}
              onPress={() => open(app)}
            />
          );
        })
      )}
      <ActionRow
        icon="plus"
        title={apps?.length === 0 ? m(msg("Add your first app")) : m(msg("Add app"))}
        disabled={!props.canWrite}
        onPress={() => navigation.navigate("AddConnectedApp", { environmentId })}
      />
    </GroupedSection>
  );
}
