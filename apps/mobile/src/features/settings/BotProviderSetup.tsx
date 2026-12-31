import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { Linking, View } from "react-native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  EMPTY_PROVIDER_SETUP,
  botProviderSetupMessage,
  providerModels,
  providerOptions,
  providerStatus,
  providerAdminRequest,
  providerSetupCapabilities,
  providerSetupResult,
  providerRelayCallbackQuery,
  type BotProvider,
  type BotProviderModel,
  type BotProviderSetupState,
} from "@t3tools/client-runtime/openbot/presentation";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { T, Var, useGT } from "gt-react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotCustomProviders } from "./BotCustomProviders";
import { BotModelVisibility } from "./BotModelVisibility";
import { BotMenuRow, BotSheetRow, useLoadOnOpen } from "./BotSheetRow";
import { CatalogEnvironment } from "./CatalogEnvironment";
import { SettingsSection } from "./components/SettingsSection";

type Host = { environmentId: EnvironmentId; hostId: string };

export function BotProviderSetup(host: Host) {
  const gt = useGT();
  const { environmentId, hostId } = host;
  const modelsQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "agent.models" } },
    }),
  );
  const statusQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "agent.status" } },
    }),
  );
  const models = providerModels(modelsQuery.data) ?? [];
  const providers = providerStatus(statusQuery.data) ?? [];
  const options = providerOptions(models, providers);
  const error = modelsQuery.error ?? statusQuery.error;
  const refresh = () => {
    modelsQuery.refresh();
    statusQuery.refresh();
  };
  const stateLabel = (state: string | undefined) => {
    switch (state) {
      case "available":
        return gt`Ready`;
      case "sign-in-required":
      case "signed-out":
        return gt`Not signed in`;
      case "outdated":
        return gt`Needs an update`;
      case "error":
        return gt`Needs attention`;
      default:
        return undefined;
    }
  };
  const find = (id: string) => providers.find((provider) => provider.id === id);
  const missing = options.filter(({ id }) => find(id)?.state === "not-installed");
  const installed = options.filter((option) => !missing.includes(option));
  const row = ({ id, name }: (typeof options)[number]) => (
    <BotSheetRow key={id} label={name} detail={stateLabel(find(id)?.state)}>
      <ProviderPanel
        {...host}
        provider={id}
        status={find(id)}
        names={new Map(options.map((option) => [option.id, option.name]))}
        models={models.filter((model) => model.provider === id)}
        refresh={refresh}
      />
    </BotSheetRow>
  );
  return (
    <>
      {error && (
        <SettingsSection>
          <Text accessibilityRole="alert" className="px-4 py-3 text-danger-foreground">
            {error}
          </Text>
          <ListActionRow icon="arrow.clockwise" label={gt`Try again`} onPress={refresh} />
        </SettingsSection>
      )}
      {options.length === 0 && !error && (
        <Text className="text-foreground-muted">
          {statusQuery.isPending ? gt`Loading…` : gt`No providers found on this computer.`}
        </Text>
      )}
      {installed.length > 0 && (
        <SettingsSection
          footer={gt`Bots use these accounts. They are separate from the ones you use for code.`}
        >
          {installed.map(row)}
        </SettingsSection>
      )}
      {missing.length > 0 && (
        <SettingsSection title={gt`Not installed`}>{missing.map(row)}</SettingsSection>
      )}
      <SettingsSection title={gt`Add more`}>
        <BotSheetRow icon="square.on.square" label={gt`Agent registry`}>
          <CatalogEnvironment {...host} onChange={refresh} />
        </BotSheetRow>
        <BotSheetRow icon="plus" label={gt`Your own provider`}>
          <BotCustomProviders {...host} onChange={refresh} />
        </BotSheetRow>
      </SettingsSection>
    </>
  );
}

function ProviderPanel({
  environmentId,
  hostId,
  provider,
  status,
  names,
  models,
  refresh,
}: Host & {
  provider: string;
  status: BotProvider | undefined;
  names: ReadonlyMap<string, string>;
  models: readonly BotProviderModel[];
  refresh: () => void;
}) {
  const gt = useGT();
  const allowed = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId,
      request: { operation: "provider.runtimes.check" },
    }),
  );
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const [setup, setSetup] = useState(EMPTY_PROVIDER_SETUP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [code, setCode] = useState("");
  const [callback, setCallback] = useState("");
  const [accountId, setAccountId] = useState("");
  const [label, setLabel] = useState("");
  const [privateRevision, setPrivateRevision] = useState(0);
  const lock = useRef(false);
  const capability = providerSetupCapabilities(provider, setup.runtimes, setup.accounts);
  const runtime = setup.runtimes?.providers.find((row) => row.id === provider);
  const accountOptions =
    setup.accounts?.providers.find((row) => row.provider === provider)?.accounts ?? [];
  const relayId = setup.relay?.status?.result ? null : (setup.relay?.flowId ?? null);
  const providerState = status?.state;
  const codeProvider =
    setup.codeSignIn && setup.codeSignIn.kind !== "connected" && providerState !== "available"
      ? provider
      : null;
  const hostFlow = setup.hostSignIn?.result ? null : setup.hostSignIn;
  const hostFlowKind = hostFlow?.kind;
  const hostFlowProvider = hostFlow?.provider;
  const releaseSignIn = useEffectEvent(
    (ownerEnvironmentId: EnvironmentId, ownerHostId: string, requests: readonly unknown[]) => {
      for (const input of requests) {
        const request = providerAdminRequest(input);
        if (request)
          void admin({
            environmentId: ownerEnvironmentId,
            input: { hostId: ownerHostId, request },
          });
      }
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel host-owned sign-in resources when this setup view releases them.
  useEffect(
    () => () => {
      const requests: unknown[] = [];
      if (relayId) requests.push({ operation: "provider.signInRelay.cancel", flowId: relayId });
      if (codeProvider)
        requests.push({ operation: "provider.codeLogin.cancel", provider: codeProvider });
      if (hostFlowProvider)
        requests.push({
          operation:
            hostFlowKind === "account"
              ? "provider.account.signIn.cancel"
              : "provider.hostSignIn.cancel",
          provider: hostFlowProvider,
        });
      releaseSignIn(environmentId, hostId, requests);
    },
    [environmentId, hostId, relayId, codeProvider, hostFlowKind, hostFlowProvider],
  );
  const runMany = async (
    requests: readonly unknown[],
    then?: (setup: BotProviderSetupState) => readonly unknown[],
  ) => {
    if (lock.current || !allowed) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    let next = setup;
    const queue = [...requests];
    let extended = false;
    while (queue.length > 0 || (then && !extended)) {
      if (queue.length === 0) {
        extended = true;
        queue.push(...(then?.(next) ?? []));
        continue;
      }
      const input = queue.shift();
      const request = providerAdminRequest(input);
      if (!request) {
        setError(gt`This provider does not support that setup action.`);
        break;
      }
      const result = await admin({ environmentId, input: { hostId, request } });
      if (result._tag === "Failure") {
        setError(atomCommandFailureMessage(result));
        break;
      }
      next = providerSetupResult(next, request, result.value);
      if (next.error) break;
      if (
        [
          "provider.apiKey.set",
          "provider.codeLogin.submit",
          "provider.signInRelay.complete",
        ].includes(request.operation)
      ) {
        setApiKey("");
        setCode("");
        setCallback("");
        setPrivateRevision((value) => value + 1);
      }
      if (
        (request.operation === "provider.signInRelay.start" ||
          request.operation === "provider.account.signInRelay.start") &&
        next.relay
      ) {
        const statusRequest = {
          operation: "provider.signInRelay.status" as const,
          flowId: next.relay.flowId,
        };
        const status = await admin({ environmentId, input: { hostId, request: statusRequest } });
        if (status._tag === "Success")
          next = providerSetupResult(next, statusRequest, status.value);
      }
    }
    setSetup(next);
    refresh();
    setBusy(false);
    lock.current = false;
  };
  const run = (request: unknown) => void runMany([request]);
  const load = () =>
    void runMany(
      [
        { operation: "provider.accounts.list" },
        { operation: "provider.runtimes.status" },
        { operation: "provider.default.read" },
      ],
      (loaded) =>
        providerSetupCapabilities(provider, loaded.runtimes, loaded.accounts).apiKey
          ? [{ operation: "provider.apiKey.state", provider }]
          : [],
    );
  useLoadOnOpen(allowed, load);
  const active = Boolean(relayId || codeProvider || hostFlowProvider);
  const poll = useEffectEvent(async () => {
    if (lock.current) return;
    const request = relayId
      ? providerAdminRequest({ operation: "provider.signInRelay.status", flowId: relayId })
      : hostFlowProvider
        ? providerAdminRequest({
            operation:
              hostFlowKind === "account"
                ? "provider.account.signIn.status"
                : "provider.hostSignIn.status",
            provider: hostFlowProvider,
          })
        : null;
    if (request) {
      const result = await admin({ environmentId, input: { hostId, request } });
      if (lock.current || result._tag === "Failure") return;
      const next = providerSetupResult(setup, request, result.value);
      setSetup(next);
      if (!next.relay?.status?.result && !next.hostSignIn?.result) return;
    }
    refresh();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sign-in finishes in a browser; the bot computer is the only one that knows when.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void poll(), 2000);
    return () => clearInterval(timer);
  }, [active]);
  const cancel = () => {
    if (relayId) run({ operation: "provider.signInRelay.cancel", flowId: relayId });
    else if (codeProvider) run({ operation: "provider.codeLogin.cancel", provider: codeProvider });
    else if (hostFlowProvider)
      run({
        operation:
          hostFlowKind === "account"
            ? "provider.account.signIn.cancel"
            : "provider.hostSignIn.cancel",
        provider: hostFlowProvider,
      });
  };
  const reconnectAccount = (selected: string | null) =>
    run(
      capability.accountRelay
        ? { operation: "provider.account.signInRelay.start", provider, accountId: selected }
        : { operation: "provider.account.signIn.start", provider, accountId: selected },
    );
  const remove = (signOut: boolean) => {
    Dialog.alert(
      signOut ? gt`Sign out?` : gt`Remove account?`,
      signOut
        ? gt`Bots using it stop working until you sign in again.`
        : gt`Bots using it switch to the main account.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: signOut ? gt`Sign out` : gt`Remove`,
          style: "destructive",
          onPress: () =>
            void runMany([
              signOut
                ? { operation: "provider.signOut", provider }
                : { operation: "provider.account.remove", provider, accountId },
              { operation: "provider.accounts.list" },
            ]),
        },
      ],
    );
  };
  const relay = setup.relay;
  const challenge = setup.codeSignIn;
  const hostSignIn = setup.hostSignIn;
  const openPage = (address: string) =>
    void Linking.openURL(address).catch(() => setError(gt`Could not open the sign-in page.`));
  const message = status && status.state !== "available" ? botProviderSetupMessage(status) : null;
  const problem = error ?? setup.error;
  const locked = busy || !allowed || active;
  const signedIn = providerState === "available";
  const defaults = setup.defaults;
  return (
    <>
      {message && <Text className="text-foreground-muted">{message}</Text>}
      {!allowed && (
        <Text className="text-foreground-muted">
          <T>You need permission to change providers.</T>
        </Text>
      )}
      {problem && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {problem}
        </Text>
      )}
      {(capability.relay ||
        capability.codeSignIn ||
        capability.hostSignIn ||
        capability.signOut) && (
        <SettingsSection title={gt`Account`}>
          {capability.relay && (
            <ListActionRow
              icon="person.crop.circle"
              label={signedIn ? gt`Sign in again on this phone` : gt`Sign in on this phone`}
              disabled={locked}
              onPress={() => run({ operation: "provider.signInRelay.start", provider })}
            />
          )}
          {capability.codeSignIn && (
            <ListActionRow
              icon="keyboard"
              label={gt`Sign in with a code`}
              disabled={locked}
              onPress={() => run({ operation: "provider.codeLogin.start", provider })}
            />
          )}
          {capability.hostSignIn && (
            <ListActionRow
              icon="desktopcomputer"
              label={gt`Sign in on the bot computer`}
              disabled={locked}
              onPress={() => run({ operation: "provider.hostSignIn.start", provider })}
            />
          )}
          {capability.signOut && signedIn && (
            <ListActionRow
              icon="xmark"
              tone="danger"
              label={gt`Sign out`}
              disabled={locked}
              onPress={() => remove(true)}
            />
          )}
        </SettingsSection>
      )}
      {relay && (
        <View className="gap-3 rounded-2xl bg-grouped-card p-4">
          <Text>
            {relay.status?.result
              ? (relay.status.result.error ?? gt`Sign-in completed.`)
              : relay.status?.authorizeUrl
                ? gt`Open the sign-in page, finish there, then come back.`
                : gt`Getting the sign-in page…`}
          </Text>
          {relay.status?.authorizeUrl && !relay.status.result && (
            <Button
              label={gt`Open sign-in page`}
              tone="primary"
              onPress={() => {
                if (relay.status?.authorizeUrl) openPage(relay.status.authorizeUrl);
              }}
            />
          )}
          {relay.status?.callback && !relay.status.result && (
            <>
              <Text>
                <T>Address of the last page</T>
              </Text>
              <AppTextInput
                key={`callback:${privateRevision}`}
                accessibilityLabel={gt`Address of the last page`}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                defaultValue=""
                onChangeText={setCallback}
                maxLength={8192}
                editable={!busy}
                className="min-h-12 rounded-xl bg-background p-3"
              />
              <Text className="text-foreground-muted">
                <T>If the last page didn’t load, paste its full address here.</T>
              </Text>
              <Button
                label={gt`Complete sign-in`}
                disabled={busy || !callback.trim()}
                onPress={() => {
                  const query = providerRelayCallbackQuery(callback, relay.status!.callback!);
                  if (query === null)
                    setError(
                      gt`That address does not match this sign-in. Copy the full return address from the browser.`,
                    );
                  else
                    run({
                      operation: "provider.signInRelay.complete",
                      flowId: relay.flowId,
                      query,
                    });
                }}
              />
            </>
          )}
        </View>
      )}
      {challenge && (
        <View className="gap-3 rounded-2xl bg-grouped-card p-4">
          {challenge.kind === "connected" || providerState === "available" ? (
            <Text>
              <T>Signed in.</T>
            </Text>
          ) : (
            <>
              <Text>
                {challenge.kind === "code"
                  ? gt`Open the sign-in page and type this code, then come back.`
                  : gt`Open the sign-in page, then paste the code it gives you.`}
              </Text>
              {challenge.kind === "code" && (
                <Text
                  selectable
                  accessibilityLabel={challenge.userCode}
                  className="text-center font-t3-bold text-3xl tracking-widest"
                >
                  {challenge.userCode}
                </Text>
              )}
              <Button
                label={gt`Open sign-in page`}
                tone="primary"
                onPress={() => openPage(challenge.verificationUrl)}
              />
              <Text className="text-foreground-muted">
                <T>
                  The code works until{" "}
                  <Var>
                    {new Date(challenge.expiresAt).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </Var>
                  .
                </T>
              </Text>
              {challenge.kind === "paste" && (
                <>
                  <Text>
                    <T>Code from sign-in page</T>
                  </Text>
                  <AppTextInput
                    key={`code:${privateRevision}`}
                    accessibilityLabel={gt`Code from sign-in page`}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    defaultValue=""
                    maxLength={2048}
                    onChangeText={setCode}
                    editable={!busy}
                    className="min-h-12 rounded-xl bg-background p-3"
                  />
                  <Button
                    label={gt`Submit sign-in code`}
                    disabled={busy || !code.trim()}
                    onPress={() =>
                      run({
                        operation: "provider.codeLogin.submit",
                        provider,
                        code: code.trim(),
                      })
                    }
                  />
                </>
              )}
            </>
          )}
        </View>
      )}
      {hostSignIn && (
        <View className="gap-3 rounded-2xl bg-grouped-card p-4">
          <Text>
            {hostSignIn.result
              ? (hostSignIn.result.error ?? gt`Sign-in completed.`)
              : gt`Finish signing in on the bot computer.`}
          </Text>
          {hostSignIn.tabId && (
            <Button
              label={gt`Show the sign-in tab there`}
              tone="secondary"
              disabled={busy}
              onPress={() => run({ operation: "browser.activate", tabId: hostSignIn.tabId! })}
            />
          )}
        </View>
      )}
      {active && (
        <Button label={gt`Cancel sign-in`} tone="secondary" disabled={busy} onPress={cancel} />
      )}
      {capability.multipleAccounts && (
        <SettingsSection
          title={gt`More accounts`}
          footer={gt`Each bot can use a different account.`}
        >
          {accountOptions.map((account) => (
            <ListRow
              key={account.id}
              label={
                account.label ??
                account.email ??
                (account.id === "default" ? gt`Main account` : account.id)
              }
              detail={
                account.state === "connected"
                  ? gt`Connected`
                  : account.state === "connecting"
                    ? gt`Connecting…`
                    : gt`Not signed in`
              }
              disabled={busy || active}
              onPress={() => {
                setAccountId(account.id === accountId ? "" : account.id);
                setLabel(account.label ?? "");
              }}
            />
          ))}
          <ListActionRow
            icon="plus"
            label={gt`Add account`}
            disabled={locked}
            onPress={() => reconnectAccount(null)}
          />
        </SettingsSection>
      )}
      {capability.multipleAccounts && accountId !== "" && (
        <View className="gap-3 rounded-2xl bg-grouped-card p-4">
          <Text>
            <T>Account name</T>
          </Text>
          <AppTextInput
            key={`label:${accountId}`}
            accessibilityLabel={gt`Account name`}
            defaultValue={label}
            onChangeText={setLabel}
            maxLength={60}
            editable={!locked}
          />
          <Button
            label={gt`Save name`}
            disabled={locked}
            onPress={() =>
              void runMany([
                {
                  operation: "provider.account.rename",
                  provider,
                  accountId,
                  label: label.trim() || null,
                },
                { operation: "provider.accounts.list" },
              ])
            }
          />
          <Button
            label={gt`Sign in again`}
            tone="secondary"
            disabled={locked}
            onPress={() => reconnectAccount(accountId)}
          />
          {accountId !== "default" && (
            <Button
              label={gt`Remove account`}
              tone="danger"
              disabled={locked}
              onPress={() => remove(false)}
            />
          )}
        </View>
      )}
      {capability.apiKey && (
        <View className="gap-3 rounded-2xl bg-grouped-card p-4">
          <Text>
            <T>API key</T>
          </Text>
          <AppTextInput
            key={`key:${privateRevision}`}
            accessibilityLabel={gt`API key`}
            placeholder={
              setup.keyState === "saved"
                ? gt`A key is saved. Paste a new one to replace it.`
                : gt`Paste your key`
            }
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            defaultValue=""
            maxLength={512}
            onChangeText={setApiKey}
            editable={!locked}
          />
          {setup.keyState === "unreadable" && (
            <Text accessibilityRole="alert" className="text-danger-foreground">
              <T>The saved key can’t be read. Paste it again.</T>
            </Text>
          )}
          <Button
            label={gt`Save key`}
            disabled={locked || !apiKey.trim()}
            onPress={() =>
              void runMany([
                { operation: "provider.apiKey.set", provider, key: apiKey.trim() },
                { operation: "provider.apiKey.state", provider },
              ])
            }
          />
          {setup.keyState && setup.keyState !== "missing" && (
            <Button
              label={gt`Remove key`}
              tone="secondary"
              disabled={locked}
              onPress={() =>
                void runMany([
                  { operation: "provider.apiKey.clear", provider },
                  { operation: "provider.apiKey.state", provider },
                ])
              }
            />
          )}
        </View>
      )}
      {capability.managed && (
        <SettingsSection title={gt`Software on the bot computer`}>
          <ListRowLayout
            label={
              runtime?.version
                ? gt`Version ${{ version: runtime.version }}`
                : providerState === "not-installed"
                  ? gt`Not installed`
                  : gt`Uses the copy already on that computer`
            }
            description={runtime?.message ?? undefined}
          />
          {runtime?.phase === "downloading" ? (
            <ListActionRow
              icon="xmark"
              label={gt`Cancel download`}
              disabled={busy || !allowed}
              onPress={() => run({ operation: "provider.runtimes.cancel", provider })}
            />
          ) : (
            <ListActionRow
              icon="arrow.down.circle"
              label={
                runtime?.version
                  ? gt`Update`
                  : providerState === "not-installed"
                    ? gt`Install`
                    : gt`Install a separate copy`
              }
              disabled={locked}
              onPress={() => run({ operation: "provider.runtimes.download", provider })}
            />
          )}
          <ListActionRow
            icon="arrow.clockwise"
            label={gt`Check for updates`}
            disabled={busy || !allowed}
            onPress={() => run({ operation: "provider.runtimes.check" })}
          />
        </SettingsSection>
      )}
      {models.length > 0 && (
        <SettingsSection title={gt`Models`}>
          <BotMenuRow
            label={gt`Default for new bots`}
            detail={
              !defaults
                ? undefined
                : defaults.provider === provider
                  ? (models.find((model) => model.id === defaults.model)?.name ??
                    gt`Provider’s choice`)
                  : defaults.provider
                    ? (names.get(defaults.provider) ?? defaults.provider)
                    : gt`Not set`
            }
            value={defaults?.provider === provider ? defaults.model : null}
            options={models.map((model) => ({ id: model.id, name: model.name }))}
            disabled={locked || !defaults}
            onChange={(model) => run({ operation: "provider.default.update", provider, model })}
          />
          <BotSheetRow label={gt`Models to show`}>
            <BotModelVisibility
              environmentId={environmentId}
              hostId={hostId}
              provider={provider}
              onChange={refresh}
            />
          </BotSheetRow>
        </SettingsSection>
      )}
    </>
  );
}
