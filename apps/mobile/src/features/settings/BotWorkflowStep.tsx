import type { OpenbotWorkflowGraph } from "@t3tools/contracts/openbotWorkflows";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  channelScheduleDraft,
  channelScheduleParse,
  channelScheduleValue,
  providerModels,
  providerStatus,
  routineScheduleText,
  workflowFieldLabel,
  workflowSetField,
  workflowStartText,
  type ChannelScheduleDraft,
} from "@t3tools/client-runtime/openbot/presentation";
import { useState } from "react";
import { FormField } from "./BotFormParts";
import { BotScheduleFields } from "./BotScheduleFields";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { BotProviderChoice } from "./BotProviderChoice";
import { BotMenuRow } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useGT } from "gt-react-native";

type Scope = { environmentId: EnvironmentId; hostId: string };
type Node = OpenbotWorkflowGraph["nodes"][number];
const zone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What one workflow step does. Settings made on the computer that don't fit a phone show as text. */
export function BotWorkflowStepFields({
  graph,
  node,
  agents,
  scope,
  disabled,
  onChange,
}: {
  graph: OpenbotWorkflowGraph;
  node: Node;
  agents: readonly { id: string; name: string }[];
  scope: Scope;
  disabled: boolean;
  onChange: (graph: OpenbotWorkflowGraph) => void;
}) {
  const gt = useGT();
  const locked = disabled || Boolean(node.locked);
  const field = (key: string, fallback = "") => String(node.fields[key] ?? fallback);
  const set = (key: string, value: string | number | boolean) =>
    onChange(workflowSetField(graph, node.id, key, value));
  const patch = (next: Partial<Node>) =>
    onChange({
      ...graph,
      nodes: graph.nodes.map((item) => (item.id === node.id ? { ...item, ...next } : item)),
    });
  const input = (key: string, multiline: boolean) => (
    <FormField
      key={key}
      label={workflowFieldLabel(key)}
      value={field(key)}
      multiline={multiline}
      maxLength={20_000}
      editable={!locked}
      onChangeText={(text) => set(key, text)}
      {...(multiline ? {} : { autoCapitalize: "none" as const, autoCorrect: false })}
    />
  );

  if (node.kind === "trigger") {
    const kind = field("trigger", "manual");
    const kinds = ["manual", "schedule", "webhook"].map((id) => ({
      id,
      name: workflowStartText(id),
    }));
    const known = kinds.some((option) => option.id === kind);
    return (
      <>
        <SettingsSection
          {...(kind === "webhook"
            ? { footer: gt`Set up the address and secret for events on the computer.` }
            : known
              ? {}
              : { footer: gt`This start is set up on the computer.` })}
        >
          <BotMenuRow
            label={gt`Starts`}
            value={kind}
            {...(known ? {} : { detail: workflowStartText(kind) })}
            options={kinds}
            disabled={locked}
            onChange={(next) =>
              patch({
                fields: {
                  ...node.fields,
                  trigger: next,
                  ...(next === "schedule" ? { timezone: zone() } : {}),
                },
                ...(next === "schedule" && node.schedule === undefined
                  ? { schedule: { kind: "daily", time: "09:00" } }
                  : {}),
              })
            }
          />
        </SettingsSection>
        {kind === "schedule" && (
          <StepSchedule
            key={node.id}
            schedule={node.schedule}
            timezone={field("timezone", "UTC")}
            disabled={locked}
            onChange={(schedule) => patch({ schedule })}
            onTimezoneChange={(timezone) => set("timezone", timezone)}
          />
        )}
      </>
    );
  }
  if (node.kind === "output") {
    const target = field("target", "notify");
    return (
      <>
        <SettingsSection
          {...(target === "notify" ? {} : { footer: gt`Change where this goes on the computer.` })}
        >
          <BotMenuRow
            label={gt`Send to`}
            value={target}
            {...(target === "notify" ? {} : { detail: target })}
            options={[{ id: "notify", name: gt`Notification` }]}
            disabled={locked || target === "notify"}
            onChange={(next) => set("target", next)}
          />
        </SettingsSection>
        {target === "notify" && input("title", false)}
      </>
    );
  }
  const long = new Set(["prompt", "system", "task", "rule", "question", "text"]);
  return (
    <>
      {node.kind === "agent" && (
        <SettingsSection>
          <BotMenuRow
            label={gt`Bot`}
            value={field("agentId") || null}
            {...(agents.some((agent) => agent.id === field("agentId"))
              ? {}
              : { detail: gt`Choose…` })}
            options={agents}
            disabled={locked}
            onChange={(id) => set("agentId", id)}
          />
        </SettingsSection>
      )}
      {node.kind === "llm" && (
        <StepModel
          scope={scope}
          fields={node.fields}
          disabled={locked}
          onChange={(fields) => patch({ fields: { ...node.fields, ...fields } })}
        />
      )}
      {Object.entries(node.fields).map(([key, value]) => {
        if (node.kind === "agent" && key === "agentId") return null;
        if (node.kind === "llm" && ["provider", "model", "effort"].includes(key)) return null;
        if (typeof value === "boolean")
          return (
            <SettingsSection key={key}>
              <SettingsSwitchRow
                label={workflowFieldLabel(key)}
                value={value}
                disabled={locked}
                onValueChange={(next) => set(key, next)}
              />
            </SettingsSection>
          );
        if (typeof value === "number")
          return (
            <FormField
              key={key}
              label={workflowFieldLabel(key)}
              value={String(value)}
              keyboardType="numbers-and-punctuation"
              editable={!locked}
              onChangeText={(text) => {
                if (Number.isFinite(Number(text))) set(key, Number(text));
              }}
            />
          );
        return input(key, long.has(key));
      })}
    </>
  );
}

function StepModel({
  scope: { environmentId, hostId },
  fields,
  disabled,
  onChange,
}: {
  scope: Scope;
  fields: Node["fields"];
  disabled: boolean;
  onChange: (fields: { provider: string; model: string; effort: string }) => void;
}) {
  const models = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "agent.models" } },
    }),
  );
  const status = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "agent.status" } },
    }),
  );
  return (
    <BotProviderChoice
      value={{
        provider: String(fields.provider ?? ""),
        model: String(fields.model ?? ""),
        reasoningEffort: fields.effort ? String(fields.effort) : null,
      }}
      models={providerModels(models.data) ?? []}
      providers={providerStatus(status.data) ?? []}
      disabled={disabled}
      onChange={({ provider, model, reasoningEffort }) =>
        onChange({ provider, model, effort: reasoningEffort ?? "" })
      }
    />
  );
}

function StepSchedule({
  schedule,
  timezone,
  disabled,
  onChange,
  onTimezoneChange,
}: {
  schedule: Node["schedule"];
  timezone: string;
  disabled: boolean;
  onChange: (schedule: NonNullable<Node["schedule"]>) => void;
  onTimezoneChange: (timezone: string) => void;
}) {
  const gt = useGT();
  const saved = channelScheduleParse(schedule);
  const [draft, setDraft] = useState<ChannelScheduleDraft | null>(null);
  const preserved =
    draft !== null
      ? null
      : saved === null
        ? gt`Set on the computer`
        : saved.kind === "advanced"
          ? routineScheduleText(saved)
          : null;
  return (
    <BotScheduleFields
      draft={
        draft ?? channelScheduleDraft(saved?.kind === "advanced" ? undefined : (saved ?? undefined))
      }
      preserved={preserved}
      timezone={timezone}
      disabled={disabled}
      onChange={(next) => {
        setDraft(next);
        const value = channelScheduleValue(next);
        if (value) onChange({ ...value });
      }}
      onTimezoneChange={onTimezoneChange}
    />
  );
}
