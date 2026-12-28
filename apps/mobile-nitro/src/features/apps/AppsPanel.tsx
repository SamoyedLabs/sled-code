import { useAtomValue } from "@effect/atom-react";
import {
  CONNECTED_APPS_PURPOSE,
  connectedAppGroups,
  connectedAppsView,
  connectedAppSummary,
} from "@t3tools/client-runtime/connected-apps";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ConnectedAppOffer, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useNavigation } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import type { AppsRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import type { HeaderMenu } from "../../ui/NavigationBar.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useTextRoles } from "../../ui/typography.ts";
import { confirmAlert } from "../../ui/uikit.ts";
import { Note } from "../settings/controls.tsx";
import { ConnectedAppIcon, EntryRow } from "./EntryRow.tsx";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction.ts";

const NOTHING = Atom.make(AsyncResult.initial<never>()).pipe(Atom.withLabel("nitro:no-apps"));

/** The apps agents work with, such as Gmail and Linear, and those that can be connected. */
export function useAppsPanel({
  environmentId,
  enabled,
  query,
}: {
  readonly environmentId: EnvironmentId;
  readonly enabled: boolean;
  readonly query: string;
}) {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<AppsRoutes>>();
  const status = useAtomValue(
    enabled ? serverEnvironment.connectedApps({ environmentId, input: {} }) : NOTHING,
  );
  const known = AsyncResult.getOrElse(status, () => null);
  const view = known === null ? null : connectedAppsView(known, m);
  const usable = view?.usable === true;
  const list = useAtomValue(
    usable ? serverEnvironment.connectedAppsList({ environmentId, input: {} }) : NOTHING,
  );
  const search = useAtomValue(
    usable ? serverEnvironment.connectedAppsSearch({ environmentId, input: { query } }) : NOTHING,
  );
  const found = AsyncResult.getOrElse(search, () => null);
  // The last matches stay up while the next ones load.
  const [shown, setShown] = useState(found);
  if (found !== null && found !== shown) setShown(found);
  const canWrite = useAtomValue(
    serverEnvironment.setConnectedAppsEnabled.permissionAtom(environmentId),
  );
  const { busy, error, run } = useConnectedAppsAction();
  const [adding, setAdding] = useState<string | null>(null);

  const setEnabled = (next: boolean) =>
    run(() =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.setConnectedAppsEnabled,
        { environmentId, input: { enabled: next } },
        QUIET,
      ),
    );
  const open = async ({ id, name, app }: ConnectedAppOffer) => {
    if (app !== null) return navigation.navigate("ConnectedApp", { environmentId, app, name });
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
      navigation.navigate("ConnectedApp", { environmentId, app: added.value.app, name });
    }
  };
  const turnOff = async () => {
    const confirmed = await confirmAlert({
      title: mNow(msg("Turn off apps?")),
      message: mNow(msg("Agents can’t use them until you turn them on again. Nothing is deleted.")),
      confirmTitle: mNow(msg("Turn off")),
    });
    if (confirmed) await setEnabled(false);
  };

  const menus: ReadonlyArray<HeaderMenu> =
    usable && canWrite && view.on
      ? [
          {
            id: "apps",
            title: m(msg("More options for apps")),
            icon: "ellipsis",
            items: [
              {
                id: "off",
                title: m(msg("Turn off apps")),
                icon: "power",
                disabled: busy,
                onPress: () => void turnOff(),
              },
            ],
          },
        ]
      : [];
  const failure = error === null ? null : <Note tone="danger">{error}</Note>;

  if (view === null || !usable) {
    return {
      menus,
      content: (
        <Invite
          title={m(msg("Connect your apps"))}
          detail={m(CONNECTED_APPS_PURPOSE)}
          icon="square.grid.2x2"
        >
          {view === null ? (
            AsyncResult.isFailure(status) ? (
              <Note tone="danger">{m(msg("Your apps didn’t answer. Try again in a moment."))}</Note>
            ) : (
              <ActivityIndicator />
            )
          ) : (
            <>
              {canWrite && view.canChange && !view.on ? (
                <Button
                  tone="primary"
                  label={m(msg("Turn on"))}
                  disabled={busy}
                  onPress={() => void setEnabled(true)}
                />
              ) : null}
              <CenteredText>{view.detail}</CenteredText>
            </>
          )}
          {failure}
        </Invite>
      ),
    };
  }

  const apps = AsyncResult.getOrElse(list, () => null)?.apps;
  if (apps === undefined || shown === null) {
    return {
      menus,
      content:
        AsyncResult.isFailure(list) || AsyncResult.isFailure(search) ? (
          <Note tone="danger">{m(msg("Your apps didn’t answer. Try again in a moment."))}</Note>
        ) : (
          <View layout={{ alignItems: "center", paddingTop: 48 }}>
            <ActivityIndicator />
          </View>
        ),
    };
  }
  const groups = connectedAppGroups(apps, shown.apps, query);
  const more = shown.total - shown.apps.length;
  return {
    menus,
    content: (
      <>
        {failure}
        {groups.connected.length === 0 && query === "" ? (
          <Note>{m(CONNECTED_APPS_PURPOSE)}</Note>
        ) : null}
        {groups.connected.length > 0 ? (
          <GroupedSection title={m(msg("Connected"))}>
            {groups.connected.map((app) => {
              const summary = connectedAppSummary(app, m);
              return (
                <EntryRow
                  key={app.id}
                  icon={<ConnectedAppIcon icon={app.icon} />}
                  title={app.name}
                  detail={summary.text}
                  warning={summary.broken}
                  trailing={<Icon name="chevron.right" size={16} color={theme.chevron} />}
                  onPress={() =>
                    navigation.navigate("ConnectedApp", {
                      environmentId,
                      app: app.id,
                      name: app.name,
                    })
                  }
                />
              );
            })}
          </GroupedSection>
        ) : null}
        {groups.available.length > 0 ? (
          <GroupedSection
            {...(groups.connected.length === 0
              ? {}
              : { title: query === "" ? m(msg("Popular")) : m(msg("Available")) })}
            {...(more > 0
              ? {
                  footer: m(
                    msg`${{ count: more.toLocaleString() }} more apps. Search to find them.`,
                  ),
                }
              : {})}
          >
            {groups.available.map((offer) => (
              <EntryRow
                key={offer.id}
                icon={<ConnectedAppIcon icon={offer.icon} />}
                title={offer.name}
                detail={offer.description}
                trailing={
                  !canWrite ? undefined : adding === offer.id ? (
                    <ActivityIndicator />
                  ) : (
                    <Pill>{m(msg({ context: "button, sign in to an app" })`Connect`)}</Pill>
                  )
                }
                onPress={canWrite && !busy ? () => void open(offer) : undefined}
              />
            ))}
          </GroupedSection>
        ) : groups.connected.length === 0 ? (
          <CenteredText>{m(msg`No app matches “${{ query }}”.`)}</CenteredText>
        ) : null}
      </>
    ),
  };
}

function Pill(props: { readonly children: string }) {
  const theme = useTheme();
  const size = useTextRoles();
  return (
    <View
      layout={{ paddingLeft: 14, paddingRight: 14, height: 30, justifyContent: "center" }}
      style={{ background: theme.secondaryButton, cornerRadius: 15 }}
    >
      <Text
        fontSize={size("footnote")}
        fontWeight="medium"
        color={theme.secondaryButtonForeground}
        numberOfLines={1}
      >
        {props.children}
      </Text>
    </View>
  );
}

export function CenteredText(props: { readonly children: string }) {
  const theme = useTheme();
  const size = useTextRoles();
  return (
    <Text
      fontSize={size("footnote")}
      color={theme.muted}
      textAlign="center"
      numberOfLines={0}
      layout={{ alignSelf: "stretch" }}
    >
      {props.children}
    </Text>
  );
}

/** What a tab without anything in it is for, and the one thing to do about it. */
export function Invite(props: {
  readonly icon: string;
  readonly title: string;
  readonly detail: string;
  readonly children?: React.ReactNode;
}) {
  const theme = useTheme();
  const size = useTextRoles();
  return (
    <View layout={{ alignItems: "center", gap: 16, paddingTop: 48, paddingHorizontal: 16 }}>
      <Icon name={props.icon} size={36} color={theme.muted} />
      <View layout={{ alignSelf: "stretch", gap: 6 }}>
        <Text
          fontSize={size("headline")}
          fontWeight="semibold"
          color={theme.foreground}
          textAlign="center"
          numberOfLines={0}
        >
          {props.title}
        </Text>
        <CenteredText>{props.detail}</CenteredText>
      </View>
      {props.children}
    </View>
  );
}
