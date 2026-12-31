import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { FormField, Muted, Problem } from "../settings/BotFormParts";
import { BotMenuRow } from "../settings/BotSheetRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { runStatusText } from "@t3tools/client-runtime/openbot/presentation";
import { useBotRoutineDiscovery, useBotRoutineFlows } from "./useBotRoutines";
import { T, useGT } from "gt-react-native";

type Host = { environmentId: EnvironmentId; hostId: string };
type Agent = { id: string; name: string };
type Editing = { linkId: string | null; routineId: string; to: string; instruction: string };

/** Hands one bot's routine answer to another bot. */
export function BotRoutineFlows({ environmentId, hostId }: Host) {
  const gt = useGT();
  const { agents, error } = useBotRoutineDiscovery(environmentId, hostId);
  const [picked, setPicked] = useState<string | null>(null);
  const agentId = picked ?? agents[0]?.id ?? null;
  return (
    <>
      <Muted>
        <T>When a bot finishes a routine, another bot can carry on with its answer.</T>
      </Muted>
      <Problem>{error}</Problem>
      {agents.length > 0 && (
        <SettingsSection>
          <BotMenuRow
            label={gt`Bot with the routine`}
            value={agentId}
            options={agents}
            onChange={setPicked}
          />
        </SettingsSection>
      )}
      {agentId && (
        <Flows
          key={`${hostId}:${agentId}`}
          environmentId={environmentId}
          hostId={hostId}
          agentId={agentId}
          agents={agents}
        />
      )}
    </>
  );
}

function Flows({
  environmentId,
  hostId,
  agentId,
  agents,
}: Host & { agentId: string; agents: readonly Agent[] }) {
  const gt = useGT();
  const flows = useBotRoutineFlows(environmentId, hostId, agentId);
  const [editing, setEditing] = useState<Editing | null>(null);
  const { canvas } = flows;
  const disabled = flows.busy || !flows.canWrite;
  const agentName = (id: string) =>
    agents.find((agent) => agent.id === id)?.name ?? gt`Unavailable bot`;
  const routineName = (id: string) =>
    canvas?.routines.find((flow) => flow.routine.id === id)?.routine.name || gt`Untitled routine`;
  if (!canvas)
    return flows.error ? (
      <>
        <Problem>{flows.error}</Problem>
        <Button label={gt`Try again`} fullWidth onPress={flows.refresh} />
      </>
    ) : (
      <Muted>
        <T>Loading…</T>
      </Muted>
    );
  if (canvas.routines.length === 0)
    return (
      <Muted>
        <T>This bot has no routines yet. Add one first.</T>
      </Muted>
    );
  if (editing) {
    const from = canvas.routines.find((flow) => flow.routine.id === editing.routineId)?.routine
      .agentId;
    const done = (ok: boolean) => {
      if (ok) setEditing(null);
    };
    return (
      <>
        <SettingsSection>
          <BotMenuRow
            label={gt`After routine`}
            value={editing.routineId}
            options={canvas.routines.map(({ routine }) => ({
              id: routine.id,
              name: routine.name || gt`Untitled routine`,
            }))}
            disabled={disabled || editing.linkId !== null}
            onChange={(routineId) => setEditing({ ...editing, routineId, to: "" })}
          />
          <BotMenuRow
            label={gt`Give the answer to`}
            value={editing.to || null}
            {...(editing.to ? {} : { detail: gt`Choose…` })}
            options={agents.filter((agent) => agent.id !== from)}
            disabled={disabled || editing.linkId !== null}
            onChange={(to) => setEditing({ ...editing, to })}
          />
        </SettingsSection>
        <FormField
          label={gt`What to do with it`}
          value={editing.instruction}
          onChangeText={(instruction) => setEditing({ ...editing, instruction })}
          multiline
          maxLength={100_000}
          editable={!disabled}
        />
        <Problem>{flows.error}</Problem>
        <Button
          tone="primary"
          fullWidth
          label={editing.linkId ? gt`Save changes` : gt`Connect`}
          loading={flows.busy}
          disabled={disabled || !from || !editing.to}
          onPress={() => {
            if (editing.linkId)
              void flows
                .act({
                  operation: "routineFlow.updateLink",
                  linkId: editing.linkId,
                  instruction: editing.instruction,
                })
                .then(done);
            else if (from)
              void flows
                .act({
                  operation: "routineFlow.connect",
                  routineId: editing.routineId,
                  fromAgentId: from,
                  toAgentId: editing.to,
                  instruction: editing.instruction,
                })
                .then(done);
          }}
        />
        <Button label={gt`Cancel`} fullWidth onPress={() => setEditing(null)} />
        {editing.linkId && (
          <Button
            label={gt`Disconnect`}
            tone="danger"
            fullWidth
            disabled={disabled}
            onPress={() =>
              void Dialog.confirm({
                title: gt`Disconnect these bots?`,
                message: gt`The answer is no longer passed along. Both bots stay.`,
                confirmText: gt`Disconnect`,
                destructive: true,
                onConfirm: () =>
                  void flows
                    .act({ operation: "routineFlow.disconnect", linkId: editing.linkId! })
                    .then(done),
              })
            }
          />
        )}
      </>
    );
  }
  const steps = canvas.routines.flatMap((flow) => flow.steps).slice(-10);
  return (
    <>
      <Problem>{flows.error}</Problem>
      <SettingsSection>
        {canvas.links.map((link) => (
          <ListRow
            key={link.id}
            label={`${agentName(link.fromAgentId)} → ${agentName(link.toAgentId)}`}
            description={routineName(link.routineId)}
            disabled={disabled}
            onPress={() =>
              setEditing({
                linkId: link.id,
                routineId: link.routineId,
                to: link.toAgentId,
                instruction: link.instruction,
              })
            }
          />
        ))}
        <ListActionRow
          icon="plus"
          label={gt`Connect two bots`}
          disabled={disabled || agents.length < 2}
          onPress={() =>
            setEditing({
              linkId: null,
              routineId: canvas.routines[0]?.routine.id ?? "",
              to: "",
              instruction: "",
            })
          }
        />
      </SettingsSection>
      {steps.length > 0 && (
        <SettingsSection title={gt`Latest answers`}>
          {steps.map((step) => (
            <ListRowLayout
              key={step.id}
              label={agentName(step.agentId)}
              description={step.error ?? step.output ?? gt`No answer yet`}
              detail={runStatusText(step.status)}
            />
          ))}
        </SettingsSection>
      )}
    </>
  );
}
