import type {
  OpenbotWorkflowGraph,
  OpenbotWorkflowRunDetail,
  OpenbotWorkflowStep,
} from "@t3tools/contracts/openbotWorkflows";
import {
  workflowNodeTitle,
  workflowRunCanStop,
} from "@t3tools/client-runtime/openbot/presentation";
import { useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { BotWorkflowFlow } from "../bots/BotWorkflowFlow";
import { runStatusText } from "@t3tools/client-runtime/openbot/presentation";
import { runTimeText } from "../bots/routineRunText";
import { Problem } from "./BotFormParts";
import { SettingsSection } from "./components/SettingsSection";
import type { useBotWorkflows } from "./useBotWorkflows";
import { useGT } from "gt-react-native";

type Controller = ReturnType<typeof useBotWorkflows>;

/** A workflow's runs, newest first. Each opens on its own page. */
export function BotWorkflowRuns({
  controller,
  graph,
}: {
  controller: Controller;
  graph: OpenbotWorkflowGraph;
}) {
  const gt = useGT();
  const [open, setOpen] = useState<string | null>(null);
  const { runs, activeRun } = controller;
  const run = open !== null && activeRun?.run.id === open ? activeRun : null;
  return (
    <>
      {runs && runs.runs.length > 0 && (
        <SettingsSection title={gt`Runs`}>
          {runs.runs.map(({ run: row }) => (
            <ListRow
              key={row.id}
              label={gt`Run ${{ number: String(row.number) }}`}
              description={runTimeText(row.startedAt)}
              detail={runStatusText(row.status)}
              onPress={() => {
                controller.inspectRun(row.id);
                setOpen(row.id);
              }}
            />
          ))}
          {runs.nextBefore && (
            <ListActionRow
              icon="clock"
              label={gt`Older runs`}
              disabled={controller.busy}
              onPress={controller.older}
            />
          )}
        </SettingsSection>
      )}
      {runs && runs.soloSteps.length > 0 && (
        <View className="gap-3">
          {runs.soloSteps.map((step) => (
            <StepResult key={step.id} step={step} graph={graph} controller={controller} />
          ))}
        </View>
      )}
      {open !== null && (
        <Sheet
          title={run ? gt`Run ${{ number: String(run.run.number) }}` : gt`Run`}
          onClose={() => setOpen(null)}
        >
          <ScreenScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="gap-5 px-5 pb-8 pt-4"
          >
            {run ? (
              <RunDetail run={run} graph={graph} controller={controller} />
            ) : (
              <ListRowLayout label={gt`Loading…`} disabled />
            )}
          </ScreenScrollView>
        </Sheet>
      )}
    </>
  );
}

function RunDetail({
  run,
  graph,
  controller,
}: {
  run: OpenbotWorkflowRunDetail;
  graph: OpenbotWorkflowGraph;
  controller: Controller;
}) {
  const gt = useGT();
  const [nodeId, setNodeId] = useState("");
  const steps = nodeId ? run.steps.filter((step) => step.nodeId === nodeId) : run.steps;
  return (
    <>
      <SettingsSection>
        <ListRowLayout
          label={runStatusText(run.run.status)}
          description={runTimeText(run.run.startedAt)}
        />
        {workflowRunCanStop(run.run.status) && (
          <ListActionRow
            icon="stop.fill"
            label={gt`Stop`}
            tone="danger"
            disabled={controller.busy || !controller.canRun}
            onPress={() =>
              void controller.act({ operation: "workflow.stopRun", runId: run.run.id })
            }
          />
        )}
      </SettingsSection>
      <Problem>{controller.error ?? run.run.error}</Problem>
      <BotWorkflowFlow
        graph={graph}
        selected={nodeId}
        steps={run.steps}
        onSelect={(id) => setNodeId((current) => (current === id ? "" : id))}
      />
      {nodeId !== "" && (
        <Button label={gt`Show every step`} fullWidth onPress={() => setNodeId("")} />
      )}
      {steps.map((step) => (
        <StepResult key={step.id} step={step} graph={graph} controller={controller} />
      ))}
    </>
  );
}

function StepResult({
  step,
  graph,
  controller,
}: {
  step: OpenbotWorkflowStep;
  graph: OpenbotWorkflowGraph;
  controller: Controller;
}) {
  const gt = useGT();
  const disabled = controller.busy || !controller.canRun;
  const decide = (approved: boolean) =>
    void controller.act({ operation: "workflow.decide", stepId: step.id, approved });
  return (
    <SettingsSection>
      <ListRowLayout
        label={workflowNodeTitle(graph, step.nodeId)}
        {...(step.attempt > 1 ? { description: gt`Try ${{ count: String(step.attempt) }}` } : {})}
        detail={runStatusText(step.status)}
      />
      {(step.output || step.error) && (
        <View className="gap-2 px-4 pb-3">
          {step.output && <Text selectable>{step.output}</Text>}
          {step.error && (
            <Text selectable className="text-danger-foreground">
              {step.error}
            </Text>
          )}
        </View>
      )}
      {step.status === "approval" ? (
        <View className="flex-row gap-3 px-4 pb-4">
          <Button
            size="compact"
            tone="primary"
            label={gt`Approve`}
            disabled={disabled}
            onPress={() => decide(true)}
          />
          <Button
            size="compact"
            label={gt`Decline`}
            disabled={disabled}
            onPress={() => decide(false)}
          />
        </View>
      ) : (
        workflowRunCanStop(step.status) && (
          <ListActionRow
            icon="stop.fill"
            label={gt`Stop this step`}
            disabled={disabled}
            onPress={() => void controller.act({ operation: "workflow.stopStep", stepId: step.id })}
          />
        )
      )}
      {["failed", "stopped"].includes(step.status) && (
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Try this step again`}
          disabled={disabled}
          onPress={() => controller.start("workflow.retryStep", step.id)}
        />
      )}
    </SettingsSection>
  );
}
