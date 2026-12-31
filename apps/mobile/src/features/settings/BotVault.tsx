import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  OpenbotVaultItem,
  OpenbotVaultRequest,
  OpenbotVaultVersion,
} from "@t3tools/contracts/openbotVault";
import {
  vaultFields,
  vaultPrivateFields,
  vaultSecretFields,
  vaultDraft,
  vaultSaveRequest,
  vaultLabel,
  workflowAgents,
  type VaultKind,
} from "@t3tools/client-runtime/openbot/presentation";
import { useBotVault, type VaultController } from "./useBotVault";
import { openbot } from "../../state/openbot";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironmentQuery } from "../../state/query";
import { settingsCapabilities } from "@t3tools/client-runtime/openbot/settings";
import { isForegroundHandoffActive } from "../../lib/foreground-handoff";
import { BotVaultCodePanel, BotVaultTwoStepSetup, type BotVaultCode } from "./BotVaultTwoStep";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { AppState, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import * as Clipboard from "expo-clipboard";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { Picker } from "./BotConnectionControls";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { T, Var, msg, useGT, useMessages } from "gt-react-native";
export function BotVaultEntry(scope: { environmentId: EnvironmentId; hostId: string }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const compatibility = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId: scope.environmentId,
      input: { hostId: scope.hostId, request: { operation: "compatibility.read" } },
    }),
  );
  const canManage = useAtomValue(
    openbot.adminToHost.permissionAtom(scope.environmentId, {
      hostId: scope.hostId,
      request: { operation: "vault.list", version: "v1" },
    }),
  );
  if (!canManage || !settingsCapabilities(compatibility.data).includes("vault-v1")) return null;
  return (
    <>
      <ListRow icon="lock" label={gt`Vault`} onPress={() => setOpen(true)} />
      {open && (
        <Sheet title={gt`Vault`} onClose={() => setOpen(false)}>
          <ScreenScrollView
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets
            contentContainerClassName="px-5 pb-6 pt-4"
          >
            <BotVault {...scope} />
          </ScreenScrollView>
        </Sheet>
      )}
    </>
  );
}

function BotVault({ environmentId, hostId }: { environmentId: EnvironmentId; hostId: string }) {
  return (
    <VaultHost key={`${environmentId}:${hostId}`} environmentId={environmentId} hostId={hostId} />
  );
}
function VaultHost({ environmentId, hostId }: { environmentId: EnvironmentId; hostId: string }) {
  const gt = useGT();
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const compatibility = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "compatibility.read" } },
    }),
  );
  const caps = settingsCapabilities(compatibility.data);
  const version = caps.includes("vault-v4")
    ? "v4"
    : caps.includes("vault-v3")
      ? "v3"
      : caps.includes("vault-v2")
        ? "v2"
        : "v1";
  const controller = useBotVault(async (request) => {
    const result = await admin({ environmentId, input: { hostId, request } });
    return result._tag === "Failure"
      ? { ok: false, error: gt`Vault request failed.` }
      : { ok: true, value: result.value };
  });
  if (compatibility.isPending)
    return (
      <Text>
        <T>Opening vault…</T>
      </Text>
    );
  return (
    <VaultPanel
      key={`${environmentId}:${hostId}:${version}`}
      controller={controller}
      version={version}
      environmentId={environmentId}
      hostId={hostId}
    />
  );
}
const kinds = ["login", "card", "contact", "apiKey"] as const satisfies readonly VaultKind[];
const kindLabels = {
  login: msg("Login"),
  card: msg("Card"),
  contact: msg("Contact"),
  apiKey: msg("API key"),
};
const connectorNames = { onepassword: "1Password", bitwarden: "Bitwarden" };
const fieldLabels = {
  website: msg("Website"),
  username: msg("Username"),
  notes: msg("Notes"),
  password: msg("Password"),
  label: msg("Name"),
  name: msg("Name"),
  nameOnCard: msg("Name on card"),
  number: msg("Card number"),
  securityCode: msg("Security code"),
  expMonth: msg("Expiry month"),
  expYear: msg("Expiry year"),
  billingContactId: msg("Billing contact ID"),
  fillSites: msg("Sites it may be used on, one per line"),
  fullName: msg("Full name"),
  address: msg("Address"),
  address2: msg("Address line 2"),
  city: msg("City"),
  region: msg("State or region"),
  postalCode: msg("Postal code"),
  country: msg("Country"),
  phone: msg("Phone"),
  email: msg("Email"),
  key: msg("Key"),
};

type Authority = { environmentId: EnvironmentId; hostId: string };
function Action({
  request,
  label,
  disabled,
  onAction,
  tone = "secondary",
  row = false,
  ...authority
}: Authority & {
  request: OpenbotVaultRequest;
  label: string;
  tone?: "primary" | "secondary" | "danger";
  row?: boolean;
  disabled: boolean;
  onAction: () => void;
}) {
  const allowed = useAtomValue(
    openbot.adminToHost.permissionAtom(authority.environmentId, {
      hostId: authority.hostId,
      request,
    }),
  );
  const off = disabled || !allowed;
  return row ? (
    <ListActionRow icon="arrow.down.circle" label={label} disabled={off} onPress={onAction} />
  ) : (
    <Button label={label} tone={tone} disabled={off} onPress={onAction} />
  );
}
function VaultPanel({
  controller: c,
  version,
  ...authority
}: Authority & { controller: VaultController; version: OpenbotVaultVersion }) {
  const gt = useGT();
  const m = useMessages();
  const hasTwoStep = version === "v3" || version === "v4";
  const agentQuery = useEnvironmentQuery(
    version === "v4"
      ? openbot.readFromHost({
          environmentId: authority.environmentId,
          input: { hostId: authority.hostId, request: { operation: "agent.list" } },
        })
      : null,
  );
  const [view, setView] = useState<"list" | "entry" | "onepassword" | "bitwarden">("list");
  const [selection, setSelection] = useState<OpenbotVaultItem | null>(null);
  const [kind, setKind] = useState<VaultKind>("login");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [epoch, setEpoch] = useState(0);
  const secrets = useRef<Record<string, string>>({});
  const [setup, setSetup] = useState(false);
  const [keyChange, setKeyChange] = useState<"keep" | "update" | "remove">("keep");
  const [agentScope, setAgentScope] = useState<readonly string[] | null | undefined>(undefined);
  const [accessOpen, setAccessOpen] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);
  const [code, setCode] = useState<BotVaultCode | null>(null);
  const codeGeneration = useRef(0);
  const clear = () => {
    secrets.current = {};
    setKeyChange("keep");
    setSetup(false);
    setCodeOpen(false);
    setCode(null);
    codeGeneration.current += 1;
    setEpoch((v) => v + 1);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clear private native input buffers before the app leaves the foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active" && !isForegroundHandoffActive()) {
        secrets.current = {};
        setKeyChange("keep");
        setSetup(false);
        setCodeOpen(false);
        setCode(null);
        codeGeneration.current += 1;
        setAgentScope(undefined);
        setAccessOpen(false);
        setEpoch((v) => v + 1);
        setSelection(null);
        setView("list");
      }
    });
    return () => subscription.remove();
  }, []);
  const choose = (item: OpenbotVaultItem | null) => {
    clear();
    setSelection(item);
    setFields(vaultDraft(item));
    setKind(item?.kind ?? "login");
    setAgentScope(undefined);
    setAccessOpen(false);
  };
  const edit = (item: OpenbotVaultItem | null) => {
    choose(item);
    setLocalError(null);
    setView("entry");
  };
  const close = () => {
    choose(null);
    setView("list");
  };
  const connector = (next: "onepassword" | "bitwarden") => {
    clear();
    setLocalError(null);
    setView(next);
    void c.run({
      operation: next === "onepassword" ? "vault.onepassword.status" : "vault.bitwarden.status",
    });
  };
  const run = (request: OpenbotVaultRequest) => {
    clear();
    return c.run(request);
  };
  const save = () => {
    const request = vaultSaveRequest(
      kind,
      selection?.id ?? null,
      fields,
      secrets.current,
      version,
      {
        ...(keyChange === "update"
          ? { twoStepKey: secrets.current.twoStepKey }
          : keyChange === "remove"
            ? { twoStepKey: "" }
            : {}),
        ...(agentScope === undefined ? {} : { agents: agentScope }),
      },
    );
    clear();
    if (request === null) {
      setLocalError(gt`Check the item fields and try again.`);
      return;
    }
    setLocalError(null);
    void c.run(request).then((ok) => {
      if (ok) close();
    });
  };
  const [localError, setLocalError] = useState<string | null>(null);
  const canLoad = useAtomValue(
    openbot.adminToHost.permissionAtom(authority.environmentId, {
      hostId: authority.hostId,
      request: { operation: "vault.list", version },
    }),
  );
  const startup = useEffectEvent(() => {
    if (!c.state) void c.run({ operation: "vault.list", version });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize the private host inventory with this mounted Vault version and its permission.
  useEffect(() => {
    if (!canLoad) return;
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) startup();
    });
    return () => {
      mounted = false;
    };
  }, [canLoad]);
  const effectiveScope = agentScope === undefined ? (selection?.agents ?? null) : agentScope;
  const refreshCode = async () => {
    if ((version !== "v3" && version !== "v4") || !selection) return;
    const generation = ++codeGeneration.current;
    const next = await c.getCode(version, selection.id);
    if (generation === codeGeneration.current) setCode(next);
  };
  const reloadCode = useEffectEvent(() => {
    void refreshCode();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch the next private verification code only while its exact login is visible.
  useEffect(() => {
    if (!codeOpen) return;
    const delay = code ? Math.max(250, code.expiresAt - Date.now() + 100) : 30_000;
    const timer = setTimeout(reloadCode, delay);
    return () => clearTimeout(timer);
  }, [codeOpen, code]);
  const connectorLabel = (state: string | undefined) => {
    switch (state) {
      case undefined:
        return gt`Checking…`;
      case "connected":
        return gt`Connected`;
      case "connecting":
        return gt`Connecting…`;
      case "error":
        return gt`Needs attention`;
      default:
        return gt`Not connected`;
    }
  };
  const ready = c.state?.status === "ready";
  const problem = c.error ?? localError;
  const messages = (
    <>
      {problem && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {problem}
        </Text>
      )}
      {c.notice && <Text accessibilityLiveRegion="polite">{c.notice}</Text>}
    </>
  );
  const backButton = (
    <Button
      label={gt`Back`}
      icon="chevron.left"
      size="compact"
      tone="secondary"
      disabled={c.busy}
      onPress={close}
    />
  );
  if (view === "onepassword" || view === "bitwarden") {
    const status = view === "onepassword" ? c.onepassword : c.bitwarden;
    const connected = status?.state === "connected";
    return (
      <View className="gap-5" key={`${view}:${epoch}`}>
        {backButton}
        <Text accessibilityRole="header" textRole="headline">
          {connectorNames[view]}
        </Text>
        <Text className="text-foreground-muted">{connectorLabel(status?.state)}</Text>
        {view === "onepassword" && connected && c.onepassword && (
          <Text className="text-foreground-muted">
            <T>
              <Var>{c.onepassword.loginCount ?? 0}</Var> logins from{" "}
              <Var>{c.onepassword.vaultNames.join(", ")}</Var>
            </T>
          </Text>
        )}
        {status?.error && (
          <Text accessibilityRole="alert" className="text-danger-foreground">
            {status.error}
          </Text>
        )}
        {messages}
        {!connected && (
          <>
            {(view === "onepassword"
              ? ([["token", gt`Service account token`]] as const)
              : ([
                  ["serverUrl", gt`Server address`],
                  ["clientId", gt`Client ID`],
                  ["clientSecret", gt`Client secret`],
                  ["masterPassword", gt`Master password`],
                ] as const)
            ).map(([key, label]) => (
              <Private
                key={key}
                label={label}
                onChange={(value) => {
                  secrets.current[key] = value;
                }}
                disabled={c.busy}
              />
            ))}
            <Action
              {...authority}
              request={
                view === "onepassword"
                  ? { operation: "vault.onepassword.connect", token: "" }
                  : {
                      operation: "vault.bitwarden.connect",
                      serverUrl: "",
                      clientId: "",
                      clientSecret: "",
                      masterPassword: "",
                    }
              }
              label={gt`Connect`}
              disabled={c.busy}
              onAction={() => {
                const {
                  token = "",
                  serverUrl = "",
                  clientId = "",
                  clientSecret = "",
                  masterPassword = "",
                } = secrets.current;
                clear();
                void c.run(
                  view === "onepassword"
                    ? { operation: "vault.onepassword.connect", token }
                    : {
                        operation: "vault.bitwarden.connect",
                        serverUrl,
                        clientId,
                        clientSecret,
                        masterPassword,
                      },
                );
              }}
            />
          </>
        )}
        <Button
          label={gt`Check again`}
          tone="secondary"
          disabled={c.busy}
          onPress={() => connector(view)}
        />
        {status && status.state !== "idle" && (
          <Action
            {...authority}
            tone="danger"
            request={{
              operation:
                view === "onepassword"
                  ? "vault.onepassword.disconnect"
                  : "vault.bitwarden.disconnect",
            }}
            label={gt`Disconnect`}
            disabled={c.busy}
            onAction={() => {
              void run({
                operation:
                  view === "onepassword"
                    ? "vault.onepassword.disconnect"
                    : "vault.bitwarden.disconnect",
              });
            }}
          />
        )}
      </View>
    );
  }
  if (view === "entry")
    return (
      <View className="gap-5">
        {backButton}
        {messages}
        {!selection && (
          <Picker
            label={gt`Kind`}
            value={kind}
            options={kinds
              .filter((id) => id !== "apiKey" || version !== "v1")
              .map((id) => ({ id, name: m(kindLabels[id]) }))}
            disabled={c.busy}
            onChange={(value) => {
              const next = kinds.find((id) => id === value);
              if (!next) return;
              clear();
              setKind(next);
              setFields({});
              setAgentScope(undefined);
              setAccessOpen(false);
            }}
          />
        )}
        <View key={epoch} className="gap-4">
          {vaultFields[kind].map((key) => (
            <Field
              key={key}
              label={m(fieldLabels[key])}
              value={fields[key] ?? ""}
              onChange={(value) => setFields({ ...fields, [key]: value })}
              disabled={c.busy}
            />
          ))}
          {vaultPrivateFields[kind].map((key) => (
            <Private
              key={key}
              label={m(fieldLabels[key])}
              placeholder={selection ? gt`Leave empty to keep the saved one` : undefined}
              onChange={(value) => {
                secrets.current[key] = value;
              }}
              disabled={c.busy}
            />
          ))}
        </View>
        {hasTwoStep && kind === "login" && (
          <SettingsSection title={gt`Two-step verification`}>
            <View className="gap-2 px-4 py-3">
              <Text className="text-foreground-muted">
                {keyChange === "update"
                  ? gt`New key ready to save`
                  : keyChange === "remove"
                    ? gt`Key will be removed when saved`
                    : selection?.kind === "login" && selection.hasTwoStep
                      ? gt`Verification key saved`
                      : gt`No verification key`}
              </Text>
              <Button
                label={gt`Set up verification key`}
                disabled={c.busy || c.state?.status !== "ready"}
                onPress={() => setSetup(true)}
              />
              {selection?.kind === "login" && selection.hasTwoStep && (
                <>
                  <Button
                    label={gt`Show verification code`}
                    disabled={c.busy || codeOpen}
                    onPress={() => {
                      setCodeOpen(true);
                      void refreshCode();
                    }}
                  />
                  <Button
                    label={
                      keyChange === "remove"
                        ? gt`Keep verification key`
                        : gt`Remove verification key`
                    }
                    disabled={c.busy}
                    onPress={() => {
                      delete secrets.current.twoStepKey;
                      setKeyChange(keyChange === "remove" ? "keep" : "remove");
                    }}
                  />
                </>
              )}
            </View>
          </SettingsSection>
        )}
        {codeOpen && (
          <BotVaultCodePanel live={code} busy={c.busy} onRefresh={() => void refreshCode()} />
        )}
        {setup && (
          <BotVaultTwoStepSetup
            onClose={() => setSetup(false)}
            onApply={(key) => {
              secrets.current.twoStepKey = key;
              setKeyChange("update");
              setSetup(false);
            }}
          />
        )}
        {version === "v4" && (
          <SettingsSection title={gt`Who can use it`}>
            <View className="gap-2 px-4 py-3">
              <Text className="text-foreground-muted">
                {effectiveScope === null
                  ? gt`Every bot`
                  : gt`Chosen bots: ${{ count: effectiveScope.length }}`}
              </Text>
              <Button
                label={accessOpen ? gt`Done` : gt`Change`}
                disabled={c.busy}
                onPress={() => setAccessOpen(!accessOpen)}
              />
            </View>
            {accessOpen && (
              <>
                <SettingsSwitchRow
                  label={gt`Every bot`}
                  value={effectiveScope === null}
                  disabled={c.busy}
                  onValueChange={(include) => setAgentScope(include ? null : [])}
                />
                {effectiveScope !== null &&
                  workflowAgents(agentQuery.data).map((agent) => (
                    <SettingsSwitchRow
                      key={agent.id}
                      label={agent.name}
                      value={effectiveScope.includes(agent.id)}
                      disabled={c.busy}
                      onValueChange={(include) =>
                        setAgentScope(
                          include
                            ? [...new Set([...effectiveScope, agent.id])]
                            : effectiveScope.filter((id) => id !== agent.id),
                        )
                      }
                    />
                  ))}
              </>
            )}
          </SettingsSection>
        )}
        <Action
          {...authority}
          tone="primary"
          request={{
            operation: "vault.save",
            version,
            input: {
              kind: "login",
              id: selection?.id ?? null,
              website: "",
              username: "",
              notes: "",
              password: null,
            },
          }}
          label={gt`Save`}
          disabled={c.busy || !ready}
          onAction={save}
        />
        {selection &&
          vaultSecretFields(selection).map((field) => (
            <SecretField
              key={`${selection.id}:${field}`}
              {...authority}
              controller={c}
              label={m(fieldLabels[field])}
              request={
                field === "key"
                  ? {
                      operation: "vault.reveal",
                      version: version === "v1" ? "v2" : version,
                      id: selection.id,
                      field,
                    }
                  : { operation: "vault.reveal", version, id: selection.id, field }
              }
            />
          ))}
        {selection && (
          <Action
            {...authority}
            tone="danger"
            request={{ operation: "vault.delete", version, id: selection.id }}
            label={gt`Delete`}
            disabled={c.busy}
            onAction={() =>
              Dialog.confirm({
                title: gt`Delete ${{ name: vaultLabel(selection) }}?`,
                message: gt`Bots can no longer use it. This can’t be undone.`,
                confirmText: gt`Delete`,
                destructive: true,
                onConfirm: () =>
                  void run({ operation: "vault.delete", version, id: selection.id }).then((ok) => {
                    if (ok) close();
                  }),
              })
            }
          />
        )}
      </View>
    );
  return (
    <View className="gap-5">
      <Text className="text-foreground-muted">
        <T>Passwords, cards and contacts bots may use to sign in or fill in forms.</T>
      </Text>
      {messages}
      {!c.state && (
        <>
          <Text className="text-foreground-muted">
            {c.busy ? gt`Loading…` : gt`The vault didn’t load.`}
          </Text>
          {!c.busy && (
            <Button
              label={gt`Try again`}
              tone="secondary"
              disabled={!canLoad}
              onPress={() => void run({ operation: "vault.list", version })}
            />
          )}
        </>
      )}
      {c.state && ready && (
        <SettingsSection title={gt`Saved here`}>
          {c.state.items.map((item) => (
            <ListRow
              key={item.id}
              label={vaultLabel(item)}
              detail={m(kindLabels[item.kind])}
              disabled={c.busy}
              onPress={() => edit(item)}
            />
          ))}
          <ListActionRow
            icon="plus"
            label={gt`Add an item`}
            disabled={c.busy}
            onPress={() => edit(null)}
          />
          <Action
            row
            {...authority}
            request={{ operation: "vault.import", csv: "" }}
            label={gt`Import passwords from a CSV file`}
            disabled={c.busy || c.state?.status !== "ready"}
            onAction={() => {
              clear();
              void DocumentPicker.getDocumentAsync({
                copyToCacheDirectory: false,
                type: ["text/csv", "text/comma-separated-values", "text/plain"],
              })
                .then(async (result) => {
                  if (result.canceled || !c.isActive()) return;
                  const asset = result.assets[0];
                  if (!asset || (asset.size !== undefined && asset.size > 1048576)) {
                    setLocalError(gt`Choose a CSV file smaller than 1 MB.`);
                    return;
                  }
                  const csv = await new File(asset.uri).text();
                  if (csv.length > 262144) {
                    setLocalError(gt`That file is too long. Split it into smaller files.`);
                    return;
                  }
                  if (await c.run({ operation: "vault.import", csv }))
                    await c.run({ operation: "vault.list", version });
                })
                .catch(() => setLocalError(gt`That file couldn’t be read.`));
            }}
          />
        </SettingsSection>
      )}
      {c.state && !ready && c.state.status !== "unreadable" && (
        <Text className="text-foreground-muted">
          <T>The vault isn’t available on this computer.</T>
        </Text>
      )}
      {c.state?.status === "unreadable" && (
        <View className="gap-3">
          <Text>
            <T>The saved vault can’t be read. Resetting it deletes everything in it for good.</T>
          </Text>
          <Action
            {...authority}
            tone="danger"
            request={{ operation: "vault.reset", version }}
            label={gt`Reset the vault`}
            disabled={c.busy}
            onAction={() =>
              Dialog.confirm({
                title: gt`Reset the vault?`,
                message: gt`Everything saved in it is deleted. This can’t be undone.`,
                confirmText: gt`Reset`,
                destructive: true,
                onConfirm: () => void run({ operation: "vault.reset", version }),
              })
            }
          />
        </View>
      )}
      <SettingsSection title={gt`Password managers`}>
        <ListRow
          label={connectorNames.onepassword}
          onPress={() => connector("onepassword")}
          disabled={c.busy}
        />
        <ListRow
          label={connectorNames.bitwarden}
          onPress={() => connector("bitwarden")}
          disabled={c.busy}
        />
      </SettingsSection>
    </View>
  );
}
type FieldProps = {
  label: string;
  value?: string;
  placeholder?: string | undefined;
  onChange: (value: string) => void;
  disabled: boolean;
};
function Field({ label, value, onChange, disabled }: FieldProps) {
  return (
    <View className="gap-2">
      <Text>{label}</Text>
      <AppTextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        autoCapitalize="none"
        autoCorrect={false}
      />
    </View>
  );
}
function Private({ label, placeholder, onChange, disabled }: FieldProps) {
  return (
    <View className="gap-2">
      <Text>{label}</Text>
      <AppTextInput
        accessibilityLabel={label}
        placeholder={placeholder}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        textContentType="none"
        autoComplete="off"
        onChangeText={onChange}
        editable={!disabled}
      />
    </View>
  );
}
function SecretField({
  controller: c,
  request,
  label,
  ...authority
}: Authority & {
  controller: VaultController;
  label: string;
  request: Extract<OpenbotVaultRequest, { operation: "vault.reveal" }>;
}) {
  const gt = useGT();
  const [value, setValue] = useState<string | null>(null);
  const active = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Hide revealed native secrets when the app leaves the foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        active.current = false;
        setValue(null);
      } else active.current = true;
    });
    return () => subscription.remove();
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A reveal response may arrive after its selected item has unmounted.
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const reveal = () => {
    setValue(null);
    void c.run(request, (secret) => {
      if (active.current) setValue(secret);
    });
  };
  const copy = () => {
    setValue(null);
    void c.run(request, async (secret) => {
      if (active.current) await Clipboard.setStringAsync(secret);
    });
  };
  return (
    <View className="gap-3">
      <Action
        {...authority}
        request={request}
        label={gt`Show ${{ field: label }}`}
        disabled={c.busy}
        onAction={reveal}
      />
      <Action
        {...authority}
        request={request}
        label={gt`Copy ${{ field: label }}`}
        disabled={c.busy}
        onAction={copy}
      />
      {value !== null && (
        <View className="gap-2">
          <AppTextInput
            accessibilityLabel={gt`Revealed secret`}
            value={value}
            editable={false}
            autoCorrect={false}
            autoCapitalize="none"
            autoComplete="off"
            textContentType="none"
            onBlur={() => setValue(null)}
          />
          <Button label={gt`Hide`} tone="secondary" onPress={() => setValue(null)} />
        </View>
      )}
    </View>
  );
}
