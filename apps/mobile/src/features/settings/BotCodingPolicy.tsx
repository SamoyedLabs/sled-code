import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { OpenbotCodingPolicyState } from "@t3tools/contracts/openbotCodingPolicy";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import {
  botCodingPolicyChoice,
  botCodingPolicyDefaults,
  botCodingPolicyView,
} from "@t3tools/client-runtime/openbot/presentation";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { useProjects } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../../components/ui/Button";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { View } from "react-native";
import { BotMenuRow } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { m } from "../../i18n/messages";
import { T, msg, useGT, useMessages } from "gt-react-native";

type Props = { environmentId: EnvironmentId; hostId: string; agentId: string };
const modes: readonly { id: RuntimeMode; label: string }[] = [
  { id: "approval-required", label: m(msg("Ask before actions")) },
  { id: "auto-accept-edits", label: m(msg("Allow edits")) },
  { id: "auto", label: m(msg("Automatic")) },
  { id: "full-access", label: m(msg("Full access")) },
];
const CURRENT_BRANCH = "HEAD";

export function BotCodingPolicy(props: Props) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    openbot.codingPolicy({
      environmentId: props.environmentId,
      input: { hostId: props.hostId, agentId: props.agentId },
    }),
  );
  const state = botCodingPolicyView(query.data);
  return (
    <>
      <Text className="px-2 text-foreground-muted">
        <T>Let this bot hand coding jobs to Sled. It keeps doing everything else itself.</T>
      </Text>
      {query.isPending && !state && (
        <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
          <T>Loading…</T>
        </Text>
      )}
      {query.error && (
        <>
          <Text accessibilityRole="alert" className="text-danger-foreground">
            {query.error}
          </Text>
          <Button label={gt`Try again`} fullWidth onPress={query.refresh} />
        </>
      )}
      {state && (
        <PolicyForm
          key={`${props.environmentId}:${props.hostId}:${props.agentId}:${state.revision}:${state.status}`}
          {...props}
          state={state}
          refresh={query.refresh}
        />
      )}
    </>
  );
}

function PolicyForm({
  environmentId,
  hostId,
  agentId,
  state,
  refresh,
}: Props & { state: OpenbotCodingPolicyState; refresh: () => void }) {
  const gt = useGT();
  const messages = useMessages();
  const [choice, setChoice] = useState(() =>
    botCodingPolicyChoice(environmentId, state.pending?.defaults ?? state.defaults),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { environments } = useEnvironments();
  const authorized = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const destinations = environments.filter(
    (row) => authorized.has(row.environmentId) && row.connection.phase === "connected",
  );
  const destination = destinations.find((row) => row.environmentId === choice.destinationId);
  const projects = useProjects();
  const providers =
    useAtomValue(
      serverEnvironment.providersValueAtom(destination?.environmentId ?? environmentId),
    ) ?? [];
  const visibleProjects = projects.filter(
    (row) => row.environmentId === destination?.environmentId && !row.archivedAt,
  );
  const visibleProviders = providers.filter(
    (row) => row.enabled && row.installed && (row.status === "ready" || row.status === "warning"),
  );
  const provider = visibleProviders.find((row) => row.instanceId === choice.instanceId);
  const defaults = botCodingPolicyDefaults(environmentId, choice, {
    authorizedEnvironmentIds: new Set(destinations.map((row) => row.environmentId)),
    projects,
    providers,
  });
  const allowed = useAtomValue(openbot.codingPolicyEnable.permissionAtom(environmentId));
  const disableAllowed = useAtomValue(openbot.codingPolicyDisable.permissionAtom(environmentId));
  const enable = useAtomCommand(openbot.codingPolicyEnable, { reportFailure: false });
  const disable = useAtomCommand(openbot.codingPolicyDisable, { reportFailure: false });
  const locked = busy || !allowed || state.status === "pending";
  const save = async () => {
    const target = state.pending?.action === "enable" ? state.pending.defaults : defaults;
    if (!target || !allowed || busy) return;
    setBusy(true);
    setError(null);
    const result = await enable({
      environmentId,
      input: { hostId, agentId, expectedRevision: state.revision, defaults: target },
    });
    if (result._tag === "Failure") setError(atomCommandFailureMessage(result));
    setBusy(false);
    refresh();
  };
  const remove = async () => {
    if (!disableAllowed || busy) return;
    setBusy(true);
    setError(null);
    const result = await disable({
      environmentId,
      input: { hostId, agentId, expectedRevision: state.revision },
    });
    if (result._tag === "Failure") setError(atomCommandFailureMessage(result));
    setBusy(false);
    refresh();
  };
  const select = (
    label: string,
    value: string,
    options: readonly { id: string; label: string }[],
    onChange: (value: string) => void,
  ) => (
    <BotMenuRow
      label={label}
      value={value}
      detail={options.find((row) => row.id === value)?.label ?? gt`Choose`}
      options={options.map((row) => ({ id: row.id, name: row.label }))}
      disabled={locked}
      onChange={onChange}
    />
  );
  const retry = state.pending?.action;
  const enabled = state.status === "enabled";
  const missing = [
    destination ? null : gt`a computer`,
    visibleProjects.some((row) => row.id === choice.projectId) ? null : gt`a project`,
    provider ? null : gt`a provider`,
    choice.model ? null : gt`a model`,
  ].filter((field) => field !== null);
  return (
    <>
      <SettingsSection title={gt`Where the work goes`}>
        {select(
          gt`Computer`,
          choice.destinationId,
          destinations.map((row) => ({ id: row.environmentId, label: row.label })),
          (value) =>
            setChoice({
              ...choice,
              destinationId: value,
              projectId: "",
              instanceId: "",
              model: "",
            }),
        )}
        {select(
          gt`Project`,
          choice.projectId,
          visibleProjects.map((row) => ({ id: row.id, label: row.title })),
          (value) => setChoice({ ...choice, projectId: value }),
        )}
        {select(
          gt`Works in`,
          choice.workspaceMode,
          [
            { id: "worktree", label: gt`Its own copy` },
            { id: "root", label: gt`The project folder` },
          ],
          (value) => {
            if (value === "worktree" || value === "root")
              setChoice({ ...choice, workspaceMode: value });
          },
        )}
      </SettingsSection>
      {choice.workspaceMode === "worktree" && (
        <View className="gap-2">
          <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
            <T>Start from branch</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt`Start from branch`}
            value={choice.baseRef === CURRENT_BRANCH ? "" : choice.baseRef}
            placeholder={gt`The branch that is open`}
            editable={!locked}
            onChangeText={(value) => setChoice({ ...choice, baseRef: value || CURRENT_BRANCH })}
            autoCapitalize="none"
            autoCorrect={false}
            className="min-h-12 rounded-xl bg-grouped-card p-3"
          />
        </View>
      )}
      <SettingsSection title={gt`Who does it`}>
        {select(
          gt`Provider`,
          choice.instanceId,
          visibleProviders.map((row) => ({
            id: row.instanceId,
            label: row.displayName ?? row.driver,
          })),
          (value) => setChoice({ ...choice, instanceId: value, model: "" }),
        )}
        {select(
          gt`Model`,
          choice.model,
          provider?.models.map((row) => ({ id: row.slug, label: row.name })) ?? [],
          (value) => setChoice({ ...choice, model: value }),
        )}
        {select(
          gt`Access`,
          choice.runtimeMode,
          modes.map((row) => ({ id: row.id, label: messages(row.label) })),
          (value) => {
            const mode = modes.find((row) => row.id === value);
            if (mode) setChoice({ ...choice, runtimeMode: mode.id });
          },
        )}
        {select(
          gt`Mode`,
          choice.interactionMode,
          [
            { id: "default", label: gt`Work` },
            ...(destination?.environmentId === environmentId &&
            provider?.showInteractionModeToggle === true
              ? [{ id: "plan", label: gt`Plan` }]
              : []),
          ],
          (value) => {
            if (value === "default" || value === "plan")
              setChoice({ ...choice, interactionMode: value });
          },
        )}
      </SettingsSection>
      {state.status === "conflict" && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          <T>
            The coding note Sled added to this bot’s instructions was edited. Put it back as shown
            below, then try again.
          </T>
        </Text>
      )}
      {retry && (
        <Text className="text-foreground-muted">
          {retry === "enable"
            ? gt`Turning this on didn’t finish. Try again.`
            : gt`Turning this off didn’t finish. Try again.`}
        </Text>
      )}
      {error && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {error}
        </Text>
      )}
      {retry !== "disable" && (
        <Button
          label={
            retry === "enable" ? gt`Try again` : enabled ? gt`Save` : gt`Let it send coding work`
          }
          tone="primary"
          fullWidth
          loading={busy}
          disabled={!allowed || state.status === "conflict" || (!defaults && retry !== "enable")}
          onPress={() => void save()}
        />
      )}
      {retry === undefined && allowed && missing.length > 0 && (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {gt`Still needed: ${{ fields: missing.join(", ") }}.`}
        </Text>
      )}
      {state.status !== "disabled" && retry !== "enable" && (
        <Button
          label={retry === "disable" ? gt`Try again` : gt`Stop sending coding work`}
          fullWidth
          disabled={!disableAllowed || busy || state.status === "conflict"}
          onPress={() => void remove()}
        />
      )}
      {state.status === "disabled" && (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          <T>
            Turning this on adds a short note to the bot’s instructions. Turning it off removes it.
          </T>
        </Text>
      )}
      {state.status === "conflict" && state.managedBlock && (
        <Text selectable textRole="footnote" className="rounded-xl bg-grouped-card p-3">
          {state.managedBlock}
        </Text>
      )}
    </>
  );
}
