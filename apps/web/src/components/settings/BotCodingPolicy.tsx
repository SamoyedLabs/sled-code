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
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
} from "../bots/upstream/settings/SettingsParts";
import { BotCodingWork } from "./BotCodingWork";
import { m } from "../../i18n/messages";
import { T, msg, useGT, useMessages } from "gt-react";

type Props = { environmentId: EnvironmentId; hostId: string; agentId: string };
const modes: readonly { id: RuntimeMode; label: string }[] = [
  { id: "approval-required", label: m(msg("Ask before actions")) },
  { id: "auto-accept-edits", label: m(msg("Allow edits")) },
  { id: "auto", label: m(msg("Automatic")) },
  { id: "full-access", label: m(msg("Full access")) },
];
const CURRENT_BRANCH = "HEAD";

/** Where a bot sends coding jobs in Sled, and the jobs it has sent. */
export function BotCodingPolicy(props: Props) {
  const query = useEnvironmentQuery(
    openbot.codingPolicy({
      environmentId: props.environmentId,
      input: { hostId: props.hostId, agentId: props.agentId },
    }),
  );
  const state = botCodingPolicyView(query.data);
  return (
    <div className="space-y-6">
      <p className="text-pretty text-sm text-muted-foreground">
        <T>Let this bot hand coding jobs to Sled. It keeps doing everything else itself.</T>
      </p>
      {query.isPending && !state && (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading…</T>
        </p>
      )}
      {query.error && (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-destructive">
            {query.error}
          </p>
          <Button size="sm" variant="outline" onClick={query.refresh}>
            <T>Try again</T>
          </Button>
        </div>
      )}
      {state && (
        <PolicyForm
          key={`${props.environmentId}:${props.hostId}:${props.agentId}:${state.revision}:${state.status}`}
          {...props}
          state={state}
          refresh={query.refresh}
        />
      )}
      <BotCodingWork {...props} />
    </div>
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
    <SettingsRow title={label}>
      <SettingsSelect
        label={label}
        value={options.some((row) => row.id === value) ? value : null}
        placeholder={gt`Choose…`}
        options={options.map((row) => ({ value: row.id, label: row.label }))}
        disabled={locked}
        onChange={onChange}
      />
    </SettingsRow>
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
        <SettingsCard>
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
          {choice.workspaceMode === "worktree" && (
            <SettingsRow title={gt`Start from branch`}>
              <div className="w-56 max-w-full">
                <Input
                  aria-label={gt`Start from branch`}
                  value={choice.baseRef === CURRENT_BRANCH ? "" : choice.baseRef}
                  placeholder={gt`The branch that is open`}
                  disabled={locked}
                  onChange={(event) =>
                    setChoice({ ...choice, baseRef: event.target.value || CURRENT_BRANCH })
                  }
                />
              </div>
            </SettingsRow>
          )}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={gt`Who does it`}>
        <SettingsCard>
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
        </SettingsCard>
      </SettingsSection>
      {state.status === "conflict" && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            <T>
              The coding note Sled added to this bot’s instructions was edited. Put it back as shown
              below, then try again.
            </T>
          </p>
          {state.managedBlock && (
            <pre className="whitespace-pre-wrap rounded-xl bg-muted/40 p-3 text-xs">
              {state.managedBlock}
            </pre>
          )}
        </div>
      )}
      {retry && (
        <p role="status" className="text-sm text-muted-foreground">
          {retry === "enable"
            ? gt`Turning this on didn’t finish. Try again.`
            : gt`Turning this off didn’t finish. Try again.`}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {retry !== "disable" && (
            <Button
              size="sm"
              disabled={
                !allowed || busy || state.status === "conflict" || (!defaults && retry !== "enable")
              }
              onClick={() => void save()}
            >
              {retry === "enable"
                ? gt`Try again`
                : enabled
                  ? gt`Save`
                  : gt`Let it send coding work`}
            </Button>
          )}
          {state.status !== "disabled" && retry !== "enable" && (
            <Button
              size="sm"
              variant="outline"
              disabled={!disableAllowed || busy || state.status === "conflict"}
              onClick={() => void remove()}
            >
              {retry === "disable" ? gt`Try again` : gt`Stop sending coding work`}
            </Button>
          )}
        </div>
        {retry === undefined && allowed && missing.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {gt`Still needed: ${{ fields: missing.join(", ") }}.`}
          </p>
        )}
        {state.status === "disabled" && (
          <p className="text-pretty text-xs text-muted-foreground">
            <T>
              Turning this on adds a short note to the bot’s instructions. Turning it off removes
              it.
            </T>
          </p>
        )}
      </div>
    </>
  );
}
