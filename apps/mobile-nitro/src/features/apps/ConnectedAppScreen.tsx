import { useAtomValue } from "@effect/atom-react";
import {
  connectedAppAccountLabel,
  connectedAppFieldLabel,
  connectedAppKeyReady,
  connectedAppMethodHint,
  connectedAppMethodLabel,
  connectedAppMethods,
  connectedAppMethodSwitch,
  connectedAppsView,
  connectedAppSummary,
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
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useTextRoles } from "../../ui/typography.ts";
import { confirmAlert, showAlert } from "../../ui/uikit.ts";
import { ActionRow, Note, SettingsPage } from "../settings/controls.tsx";
import { CenteredText } from "./AppsPanel.tsx";
import { ConnectedAppIcon } from "./EntryRow.tsx";
import { FormField } from "./FormField.tsx";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction.ts";

type KeyMethod = Extract<ConnectedAppSignInMethod, { type: "key" }>;

/** One app: connecting it, its accounts, and disconnecting it. */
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
        {list === null || AsyncResult.isWaiting(result) ? (
          <View layout={{ alignItems: "center", paddingTop: 48 }}>
            <ActivityIndicator />
          </View>
        ) : (
          <Note>{m(msg("This app is no longer connected."))}</Note>
        )}
      </SettingsPage>
    );
  }
  const { connected } = connectedAppSummary(app);
  const remove = async () => {
    const confirmed = await confirmAlert({
      title: mNow(msg`Disconnect ${{ app: app.name }}?`),
      message: mNow(msg("Your agents can’t use it any more, and its accounts are forgotten.")),
      confirmTitle: mNow(msg("Disconnect")),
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
    <SettingsPage lazy>
      <View key="app" layout={{ alignItems: "center", gap: 14, paddingTop: 12 }}>
        <ConnectedAppIcon icon={app.icon} large />
        <View layout={{ alignSelf: "stretch", gap: 6 }}>
          <Text
            fontSize={size("title")}
            fontWeight="semibold"
            color={theme.foreground}
            textAlign="center"
            numberOfLines={0}
          >
            {app.name}
          </Text>
          {app.description === null ? null : <CenteredText>{app.description}</CenteredText>}
        </View>
      </View>
      {app.services.length === 0 ? (
        <CenteredText key="ready">{m(msg("Your agents can use it now."))}</CenteredText>
      ) : null}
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
      {error === null ? null : (
        <Note key="error" tone="danger">
          {error}
        </Note>
      )}
      {canWrite ? (
        <View key="remove" layout={{ alignItems: "center" }}>
          <Pressable
            disabled={busy}
            onPress={() => void remove()}
            layout={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 16 }}
          >
            <Text fontSize={size("body")} color={theme.danger}>
              {connected ? m(msg("Disconnect")) : m(msg("Remove app"))}
            </Text>
          </Pressable>
        </View>
      ) : null}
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
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState(0);
  /** How many accounts there were when a sign-in page opened. */
  const [waitingFrom, setWaitingFrom] = useState<number | null>(null);
  const { accounts } = service;
  const target = { app: app.id, service: service.id };
  const browser = service.methods.find((method) => method.type === "browser");
  const methods = connectedAppMethods(service.methods).filter(
    (method) => method.type === "key" || opensHere,
  );
  const method = methods[chosen];
  const waiting = waitingFrom !== null && accounts.length <= waitingFrom;
  // The account a sign-in page was opened for has arrived.
  if (waitingFrom !== null && !waiting) {
    setWaitingFrom(null);
    setAdding(false);
  }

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
    <View layout={{ gap: 16 }}>
      {accounts.length === 0 ? null : (
        <GroupedSection title={app.services.length > 1 ? service.name : m(msg("Accounts"))}>
          {accounts.map((account) => (
            <GroupedRow
              key={account.id}
              icon={account.works ? "checkmark.circle" : "exclamationmark.triangle"}
              title={connectedAppAccountLabel(account.label, m)}
              {...(account.works ? {} : { subtitle: m(msg("It stopped working. Sign in again.")) })}
              disabled={busy}
              {...(canWrite ? { chevron: true, onPress: () => void manage(account) } : {})}
            />
          ))}
          {canWrite && !adding && methods.length > 0 ? (
            <ActionRow
              icon="plus"
              title={m(msg("Add another account"))}
              onPress={() => setAdding(true)}
            />
          ) : null}
        </GroupedSection>
      )}
      {!canWrite || !(adding || accounts.length === 0) ? null : (
        <>
          {accounts.length === 0 && app.services.length > 1 ? <Note>{service.name}</Note> : null}
          {method?.type === "key" ? (
            <KeyForm
              key={method.method}
              environmentId={environmentId}
              target={target}
              method={method}
              nameable={accounts.length > 0}
              onSaved={() => setAdding(false)}
            />
          ) : method?.type === "browser" ? (
            <>
              <Button
                tone="primary"
                fullWidth
                icon="safari"
                label={connectedAppMethodLabel(method, m)}
                disabled={busy}
                onPress={() => void signIn()}
              />
              {waiting ? (
                <CenteredText>
                  {m(msg("Finish in your browser. This page changes once you’re signed in."))}
                </CenteredText>
              ) : method.needsClient ? (
                <CenteredText>{connectedAppMethodHint(method, m) ?? ""}</CenteredText>
              ) : null}
            </>
          ) : null}
          {methods.map((other, index) =>
            other === method ? null : (
              <Button
                key={other.type === "key" ? other.method : "browser"}
                tone="text"
                fullWidth
                label={connectedAppMethodSwitch(other, m)}
                disabled={busy}
                onPress={() => setChosen(index)}
              />
            ),
          )}
          {browser !== undefined && !opensHere ? (
            <CenteredText>
              {m(
                msg(
                  "To sign in with a browser, open Sled Code on the machine that runs your apps.",
                ),
              )}
            </CenteredText>
          ) : null}
        </>
      )}
      {error === null ? null : <Note tone="danger">{error}</Note>}
    </View>
  );
}

function KeyForm({
  environmentId,
  target,
  method,
  nameable,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly target: { readonly app: string; readonly service: string };
  readonly method: KeyMethod;
  /** Asks what to call the account, once there is another to confuse it with. */
  readonly nameable: boolean;
  readonly onSaved: () => void;
}) {
  const m = useMessages();
  const { busy, error, run } = useConnectedAppsAction();
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const [label, setLabel] = useState("");
  const only = method.fields.length === 1;
  const save = async () => {
    const saved = await run(() =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.saveConnectedAppKey,
        { environmentId, input: { ...target, method: method.method, fields: values, label } },
        QUIET,
      ),
    );
    if (saved !== null) onSaved();
  };
  return (
    <>
      <GroupedSection>
        {method.fields.map(({ name, secret, required }) => (
          <FormField
            key={name}
            field={{
              label: only ? connectedAppMethodLabel(method, m) : connectedAppFieldLabel(name),
              ...(secret ? { input: "secret" as const } : {}),
            }}
            defaultValue=""
            placeholder={required ? "" : m(msg("Optional"))}
            onChange={(value) => setValues((last) => ({ ...last, [name]: value }))}
          />
        ))}
        {nameable ? (
          <FormField
            field={{ label: m(msg("Account name")) }}
            defaultValue=""
            placeholder={m(msg({ context: "example name of an account" })`Work`)}
            onChange={setLabel}
          />
        ) : null}
      </GroupedSection>
      {error === null ? null : <Note tone="danger">{error}</Note>}
      <Button
        tone="primary"
        fullWidth
        label={
          busy ? m(msg("Checking…")) : m(msg({ context: "button, sign in to an app" })`Connect`)
        }
        disabled={busy || !connectedAppKeyReady(method, values)}
        onPress={() => void save()}
      />
    </>
  );
}
