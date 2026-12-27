import { useAtomValue } from "@effect/atom-react";
import {
  connectedAppAccountLabel,
  connectedAppFieldLabel,
  connectedAppKeyReady,
  connectedAppMethodHint,
  connectedAppMethodLabel,
  connectedAppsView,
} from "@t3tools/client-runtime/connected-apps";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type {
  ConnectedApp,
  ConnectedAppAccount,
  ConnectedAppService,
  ConnectedAppSignInMethod,
  EnvironmentId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { openUrl } from "../../platform/native.ts";
import type { AppsRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useTextRoles } from "../../ui/typography.ts";
import { confirmAlert, promptSecrets, showAlert } from "../../ui/uikit.ts";
import { ActionRow, Note, SettingsPage } from "../settings/controls.tsx";
import { ConnectedAppIcon } from "./ConnectedAppRow.tsx";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction.ts";

type KeyMethod = Extract<ConnectedAppSignInMethod, { type: "key" }>;

/** One app: its accounts, ways to sign in, and removing it. */
export function ConnectedAppScreen() {
  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar itemStyle="standard" />
      <Page />
    </View>
  );
}

function Page() {
  const m = useMessages();
  const theme = useTheme();
  const size = useTextRoles();
  const navigation = useNavigation();
  const { environmentId, app: id } = useRoute().params as AppsRoutes["ConnectedApp"];
  const result = useAtomValue(serverEnvironment.connectedAppsList({ environmentId, input: {} }));
  const status = AsyncResult.getOrElse(
    useAtomValue(serverEnvironment.connectedApps({ environmentId, input: {} })),
    () => null,
  );
  const canWrite = useAtomValue(serverEnvironment.removeConnectedApp.permissionAtom(environmentId));
  const { busy, error, run } = useConnectedAppsAction();
  const list = AsyncResult.getOrElse(result, () => null);
  const app = list?.apps.find((candidate) => candidate.id === id);
  if (app === undefined) {
    return (
      <SettingsPage>
        <Note>
          {list === null
            ? m(msg("Loading your apps…"))
            : m(msg("This app is no longer connected."))}
        </Note>
      </SettingsPage>
    );
  }
  const remove = async () => {
    const confirmed = await confirmAlert({
      title: mNow(msg`Remove ${{ app: app.name }}?`),
      message: mNow(msg("Your agents can’t use it any more, and its accounts are forgotten.")),
      confirmTitle: mNow(msg("Remove app")),
      destructive: true,
    });
    if (!confirmed) return;
    const removed = await run(() =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.removeConnectedApp,
        { environmentId, input: { app: id } },
        QUIET,
      ),
    );
    if (removed !== null) navigation.goBack();
  };

  return (
    <SettingsPage>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 }}>
        <ConnectedAppIcon icon={app.icon} />
        <Text
          fontSize={size("footnote")}
          color={theme.muted}
          numberOfLines={0}
          layout={{ flex: 1 }}
        >
          {app.description ?? app.name}
        </Text>
      </View>
      {app.services.length === 0 ? <Note>{m(msg("Ready. It needs no account."))}</Note> : null}
      {app.services.map((service) => (
        <Service
          key={service.id}
          environmentId={environmentId}
          app={app}
          service={service}
          canWrite={canWrite}
          opensHere={status !== null && connectedAppsView(status).opensAnywhere}
        />
      ))}
      {canWrite ? (
        <GroupedSection>
          <GroupedRow
            icon="trash"
            title={m(msg("Remove app"))}
            tint={theme.danger}
            disabled={busy}
            onPress={() => void remove()}
          />
        </GroupedSection>
      ) : null}
      {error === null ? null : <Note tone="danger">{error}</Note>}
    </SettingsPage>
  );
}

function Service({
  environmentId,
  app,
  service,
  canWrite,
  opensHere,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: ConnectedApp;
  readonly service: ConnectedAppService;
  readonly canWrite: boolean;
  /** Whether a sign-in page opens on this phone, not just on the machine with the apps. */
  readonly opensHere: boolean;
}) {
  const m = useMessages();
  const { busy, error, run } = useConnectedAppsAction();
  /** How many accounts there were when a sign-in page opened. */
  const [waitingFrom, setWaitingFrom] = useState<number | null>(null);
  const { accounts, methods } = service;
  const target = { app: app.id, service: service.id };
  const browser = methods.find((method) => method.type === "browser");
  const offered = methods.filter((method) => method.type === "key" || opensHere);
  const waiting = waitingFrom !== null && accounts.length <= waitingFrom;

  const signIn = async (account?: ConnectedAppAccount) => {
    const link = await run(() =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.signInToConnectedApp,
        { environmentId, input: { ...target, ...(account ? { account: account.id } : {}) } },
        QUIET,
      ),
    );
    if (link === null) return;
    setWaitingFrom(account ? null : accounts.length);
    openUrl(link.value.url);
  };
  const enterKey = async (method: KeyMethod) => {
    const only = method.fields.length === 1;
    const typed = await promptSecrets({
      title: app.name,
      message: connectedAppMethodLabel(method, mNow),
      fields: [
        ...method.fields.map(({ name, secret, required }) => {
          const label = only ? connectedAppMethodLabel(method, mNow) : connectedAppFieldLabel(name);
          return {
            label,
            placeholder: required ? label : mNow(msg`${{ field: label }} (optional)`),
            secure: secret,
          };
        }),
        ...(accounts.length > 0
          ? [
              {
                label: mNow(msg("Account name")),
                placeholder: mNow(msg("Account name")),
                secure: false,
              },
            ]
          : []),
      ],
      confirmText: mNow(msg("Save")),
    });
    if (typed === undefined) return;
    const fields = Object.fromEntries(
      method.fields.map(({ name }, index) => [name, typed[index] ?? ""]),
    );
    if (!connectedAppKeyReady(method, fields)) return;
    await run(() =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.saveConnectedAppKey,
        {
          environmentId,
          input: {
            ...target,
            method: method.method,
            fields,
            label: typed[method.fields.length] ?? "",
          },
        },
        QUIET,
      ),
    );
  };
  const manage = async (account: ConnectedAppAccount) => {
    const again = !account.works && browser !== undefined && opensHere;
    const choice = await showAlert(
      connectedAppAccountLabel(account.label, mNow),
      account.works ? "" : mNow(msg("It stopped working. Sign in again.")),
      [
        { title: mNow(msg("Cancel")), style: "cancel" },
        { title: mNow(msg("Sign out")), style: "destructive" },
        ...(again ? [{ title: mNow(msg("Sign in again")) }] : []),
      ],
    );
    if (choice === 2) return signIn(account);
    if (choice !== 1) return;
    await run(() =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.removeConnectedAppAccount,
        { environmentId, input: { account: account.id } },
        QUIET,
      ),
    );
  };

  return (
    <>
      {accounts.length === 0 ? null : (
        <GroupedSection
          title={app.services.length > 1 ? service.name : m(msg("Accounts"))}
          {...(canWrite ? { footer: m(msg("Tap an account to sign out.")) } : {})}
        >
          {accounts.map((account) => (
            <GroupedRow
              key={account.id}
              icon={account.works ? "checkmark.circle" : "exclamationmark.triangle"}
              title={connectedAppAccountLabel(account.label, m)}
              {...(account.works ? {} : { subtitle: m(msg("It stopped working. Sign in again.")) })}
              disabled={busy}
              {...(canWrite ? { onPress: () => void manage(account) } : {})}
            />
          ))}
        </GroupedSection>
      )}
      {canWrite && offered.length > 0 ? (
        <GroupedSection
          title={
            accounts.length > 0
              ? m(msg("Add another account"))
              : app.services.length > 1
                ? service.name
                : m(msg("Sign in"))
          }
          {...(waiting
            ? {
                footer: m(
                  msg("Finish in your browser. The account shows up here once you’re signed in."),
                ),
              }
            : browser?.needsClient === true && opensHere
              ? { footer: connectedAppMethodHint(browser, m) ?? "" }
              : {})}
        >
          {offered.map((method) =>
            method.type === "browser" ? (
              <ActionRow
                key="browser"
                icon="safari"
                title={connectedAppMethodLabel(method, m)}
                disabled={busy}
                onPress={() => void signIn()}
              />
            ) : (
              <ActionRow
                key={method.method}
                icon="key"
                title={connectedAppMethodLabel(method, m)}
                busy={busy}
                busyTitle={m(msg("Checking…"))}
                onPress={() => void enterKey(method)}
              />
            ),
          )}
        </GroupedSection>
      ) : null}
      {canWrite && browser !== undefined && !opensHere ? (
        <Note>
          {m(msg("To sign in with a browser, open Sled Code on the machine that runs your apps."))}
        </Note>
      ) : null}
      {error === null ? null : <Note tone="danger">{error}</Note>}
    </>
  );
}
