import type { OpenbotWorkflowGraph } from "@t3tools/contracts/openbotWorkflows";
import {
  workflowAddNode,
  workflowCanRunNode,
  workflowConnect,
  workflowDraft,
  workflowEditable,
  workflowExecutable,
  workflowKindLabel,
  workflowNodeTitle,
  workflowRemoveNode,
} from "@t3tools/client-runtime/openbot/presentation";
import * as Crypto from "expo-crypto";
import { useState } from "react";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { runTimeText } from "../bots/routineRunText";
import { BotWorkflowFlow } from "../bots/BotWorkflowFlow";
import {
  addableKinds,
  insertAtPlace,
  placeAfter,
  placeKinds,
  type AddableKind,
} from "../bots/upstream/workflow-flow-edit";
import type { GraphPlace } from "../bots/upstream/workflow-flow-tree";
import { Muted, Problem } from "./BotFormParts";
import { BotMenuRow, BotSheetRow } from "./BotSheetRow";
import { BotWorkflowRuns } from "./BotWorkflowRuns";
import { BotWorkflowStepFields } from "./BotWorkflowStep";
import { SettingsSection } from "./components/SettingsSection";
import type { useBotWorkflows } from "./useBotWorkflows";
import { T, useGT } from "gt-react-native";

type Controller = ReturnType<typeof useBotWorkflows>;

export function BotWorkflowPage({ controller }: { controller: Controller }) {
  const gt = useGT();
  const { detail, graph, draft } = controller;
  if (!detail || !graph)
    return controller.error ? (
      <>
        <Problem>{controller.error}</Problem>
        <Button label={gt`Try again`} fullWidth onPress={controller.refresh} />
      </>
    ) : (
      <Muted>
        <T>Loading…</T>
      </Muted>
    );
  return (
    <>
      <Problem>{controller.error}</Problem>
      {controller.notice && <Muted>{controller.notice}</Muted>}
      {draft ? (
        <WorkflowEditor controller={controller} graph={graph} />
      ) : (
        <WorkflowOverview controller={controller} detail={detail} graph={graph} />
      )}
    </>
  );
}

function WorkflowOverview({
  controller,
  detail,
  graph,
}: {
  controller: Controller;
  detail: NonNullable<Controller["detail"]>;
  graph: OpenbotWorkflowGraph;
}) {
  const gt = useGT();
  const [nodeId, setNodeId] = useState("");
  const node = graph.nodes.find((item) => item.id === nodeId);
  const editable = workflowEditable(graph);
  const disabled = controller.busy || !controller.canManage;
  const { id: workflowId, title } = detail.summary;
  const why =
    graph.nodes.length === 0
      ? null
      : !editable
        ? gt`This workflow has steps this app doesn’t know yet. Update the app to change it.`
        : !workflowExecutable(graph)
          ? gt`One of these steps only runs on the computer.`
          : null;
  return (
    <>
      {graph.nodes.length === 0 ? (
        <Muted>
          <T>No steps yet. Add the first one.</T>
        </Muted>
      ) : (
        <BotWorkflowFlow
          graph={graph}
          selected={nodeId}
          onSelect={(id) => setNodeId((current) => (current === id ? "" : id))}
        />
      )}
      {why && <Muted>{why}</Muted>}
      {node && (
        <>
          <BotWorkflowStepFields
            graph={graph}
            node={node}
            agents={controller.agents}
            scope={controller.scope}
            disabled
            onChange={() => undefined}
          />
          <Button
            label={gt`Run only this step`}
            icon="play.fill"
            fullWidth
            disabled={controller.busy || !controller.canRun || !workflowCanRunNode(node)}
            onPress={() => controller.start("workflow.runStep", node.id)}
          />
        </>
      )}
      {graph.nodes.length > 0 && !node && (
        <Button
          label={gt`Run workflow`}
          tone="primary"
          icon="play.fill"
          fullWidth
          loading={controller.busy}
          disabled={!controller.canRun || !workflowExecutable(graph)}
          onPress={() => controller.start("workflow.startRun")}
        />
      )}
      <SettingsSection>
        <ListActionRow
          icon="pencil"
          label={graph.nodes.length === 0 ? gt`Add steps` : gt`Edit steps`}
          disabled={disabled || !editable}
          onPress={controller.edit}
        />
        <ListActionRow
          icon="textformat"
          label={gt`Rename`}
          disabled={disabled}
          onPress={() =>
            void Dialog.prompt({
              title: gt`Rename workflow`,
              initialValue: title,
              confirmText: gt`Save`,
              onConfirm: (next) => {
                if (next.trim() && next.trim() !== title)
                  void controller.act({
                    operation: "workflow.rename",
                    workflowId,
                    title: next.trim().slice(0, 160),
                  });
              },
            })
          }
        />
        <BotSheetRow icon="clock" label={gt`Earlier versions`}>
          <WorkflowVersions controller={controller} workflowId={workflowId} />
        </BotSheetRow>
      </SettingsSection>
      {detail.triggers.some((trigger) => trigger.nextDueAt) && (
        <SettingsSection title={gt`Next runs`}>
          {detail.triggers.map((trigger) =>
            trigger.nextDueAt ? (
              <ListRowLayout
                key={trigger.nodeId}
                label={workflowNodeTitle(graph, trigger.nodeId)}
                detail={runTimeText(trigger.nextDueAt)}
              />
            ) : null,
          )}
        </SettingsSection>
      )}
      <BotWorkflowRuns controller={controller} graph={graph} />
      <SettingsSection>
        <ListActionRow
          icon="trash"
          label={gt`Delete workflow`}
          tone="danger"
          disabled={disabled}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Delete ${{ title }}?`,
              message: gt`Its steps and past runs are deleted too. You can’t undo this.`,
              confirmText: gt`Delete`,
              destructive: true,
              onConfirm: () => void controller.act({ operation: "workflow.delete", workflowId }),
            })
          }
        />
      </SettingsSection>
    </>
  );
}

function WorkflowVersions({
  controller,
  workflowId,
}: {
  controller: Controller;
  workflowId: string;
}) {
  const gt = useGT();
  const [open, setOpen] = useState<string | null>(null);
  const { versions, versionGraph } = controller;
  const version = versions?.find((item) => item.id === open);
  if (version)
    return (
      <>
        <Problem>{controller.error}</Problem>
        <Text className="px-2 font-t3-medium">{runTimeText(version.at)}</Text>
        {versionGraph ? (
          <BotWorkflowFlow graph={versionGraph} selected="" onSelect={() => undefined} />
        ) : (
          <Muted>
            <T>Loading…</T>
          </Muted>
        )}
        <Button
          label={gt`Go back to this version`}
          tone="primary"
          fullWidth
          loading={controller.busy}
          disabled={!controller.canManage}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Go back to this version?`,
              message: gt`Today’s version stays in this list.`,
              confirmText: gt`Go back`,
              onConfirm: () =>
                void controller
                  .act({ operation: "workflow.restoreVersion", workflowId, versionId: version.id })
                  .then(() => setOpen(null)),
            })
          }
        />
        <Button label={gt`All versions`} fullWidth onPress={() => setOpen(null)} />
      </>
    );
  return versions?.length ? (
    <SettingsSection>
      {versions.map((item) => (
        <ListRow
          key={item.id}
          label={runTimeText(item.at)}
          detail={gt`Version ${{ number: String(item.revision) }}`}
          onPress={() => {
            controller.inspectVersion(item.id);
            setOpen(item.id);
          }}
        />
      ))}
    </SettingsSection>
  ) : (
    <Muted>
      {versions ? gt`Earlier versions show up here after you change the workflow.` : gt`Loading…`}
    </Muted>
  );
}

function WorkflowEditor({
  controller,
  graph,
}: {
  controller: Controller;
  graph: OpenbotWorkflowGraph;
}) {
  const gt = useGT();
  const [nodeId, setNodeId] = useState("");
  const [place, setPlace] = useState<GraphPlace | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const node = graph.nodes.find((item) => item.id === nodeId);
  const disabled = controller.busy || !controller.canManage;
  const { draft } = controller;
  const changeGraph = (next: OpenbotWorkflowGraph) => {
    if (draft) controller.setDraft({ ...draft, graph: next });
  };
  const insert = (kind: AddableKind) => {
    if (!place || disabled) return;
    const id = Crypto.randomUUID();
    const created = workflowAddNode(graph, kind, id).nodes.find((item) => item.id === id);
    const next = created && insertAtPlace(graph, place, kind, created, Crypto.randomUUID);
    if (!next) {
      controller.reportError(gt`This step doesn’t fit here anymore.`);
      return;
    }
    changeGraph(next);
    setNodeId(id);
    setPlace(null);
  };
  const editFlowStep = (id: string, action: "duplicate" | "move") => {
    if (disabled) return;
    const source = graph.nodes.find((item) => item.id === id);
    if (!source || source.locked) return;
    const kind = addableKinds.find((item) => item === source.kind);
    if (action === "move" && kind) {
      setMoving(id);
      return;
    }
    if (action !== "duplicate" || graph.nodes.length >= 200) return;
    const copy = {
      ...source,
      id: Crypto.randomUUID(),
      locked: false,
      at: { x: source.at.x + 48, y: source.at.y + 48 },
    };
    const position = placeAfter(graph, source.id);
    const next =
      kind && placeKinds(graph, position, [kind]).length > 0
        ? insertAtPlace(graph, position, kind, copy, Crypto.randomUUID)
        : null;
    changeGraph(next ?? { ...graph, nodes: [...graph.nodes, copy] });
    setNodeId(copy.id);
  };
  const chooseFlowPlace = (target: GraphPlace) => {
    if (disabled) return;
    if (!moving) {
      setPlace(target);
      return;
    }
    const source = graph.nodes.find((item) => item.id === moving);
    const kind = addableKinds.find((item) => item === source?.kind);
    const before = graph.edges.filter((edge) => edge.to === moving);
    const after = graph.edges.filter((edge) => edge.from === moving);
    if (
      !source ||
      !kind ||
      source.locked ||
      kind === "condition" ||
      before.length > 1 ||
      after.length > 1
    ) {
      controller.reportError(gt`Only a step on a single path can move.`);
      setMoving(null);
      return;
    }
    const without = workflowRemoveNode(graph, moving);
    const first = before[0];
    const next = after[0];
    const rejoined = first && next ? workflowConnect(without, { ...first, to: next.to }) : without;
    const moved =
      rejoined && placeKinds(rejoined, target, [kind]).length > 0
        ? insertAtPlace(rejoined, target, kind, source, Crypto.randomUUID)
        : null;
    if (moved) {
      changeGraph(moved);
      setNodeId(source.id);
      setMoving(null);
    } else controller.reportError(gt`This step doesn’t fit there. Pick another spot.`);
  };
  const remove = (id: string) => {
    changeGraph(workflowRemoveNode(graph, id));
    if (nodeId === id) setNodeId("");
  };
  const conflict = draft?.conflict;
  const saved = controller.detail?.graph;
  // A new workflow opens with its start step already in the draft.
  const untouched =
    graph === saved || (saved?.nodes.length === 0 && graph.nodes.length + graph.edges.length <= 1);
  const addSeparate = (kind: string) => {
    const id = Crypto.randomUUID();
    changeGraph(workflowAddNode(graph, kind, id));
    setNodeId(id);
  };
  const fits = place ? placeKinds(graph, place, addableKinds) : [];
  return (
    <>
      {moving && (
        <Muted>{gt`Tap a + to move ${{ step: workflowNodeTitle(graph, moving) }} there.`}</Muted>
      )}
      {graph.nodes.length > 0 && (
        <BotWorkflowFlow
          graph={graph}
          selected={nodeId}
          onSelect={(id) => setNodeId((current) => (current === id ? "" : id))}
          onAdd={disabled ? undefined : chooseFlowPlace}
          onEdit={disabled ? undefined : editFlowStep}
          onRemove={disabled ? undefined : remove}
        />
      )}
      {graph.nodes.length === 1 && !node && (
        <Muted>
          <T>Tap + to add what happens next.</T>
        </Muted>
      )}
      {moving && <Button label={gt`Cancel move`} fullWidth onPress={() => setMoving(null)} />}
      {!moving && !node && graph.nodes.length !== 1 && (
        <SettingsSection>
          {graph.nodes.length === 0 ? (
            <ListActionRow
              icon="plus"
              label={gt`Add a start`}
              disabled={disabled}
              onPress={() => addSeparate("trigger")}
            />
          ) : (
            <BotMenuRow
              icon="plus"
              label={gt`Add a separate step`}
              value={null}
              // Notes and shapes only show on the computer's canvas.
              options={[...addableKinds, "trigger"].map((kind) => ({
                id: kind,
                name: workflowKindLabel(kind),
              }))}
              disabled={disabled}
              onChange={addSeparate}
            />
          )}
          {graph.nodes.length > 1 && (
            <BotSheetRow
              icon="arrow.triangle.branch"
              label={gt`Connections`}
              detail={String(graph.edges.length)}
            >
              <WorkflowConnections graph={graph} disabled={disabled} onChange={changeGraph} />
            </BotSheetRow>
          )}
        </SettingsSection>
      )}
      {node && !moving && (
        <>
          <Text accessibilityRole="header" className="px-2 font-t3-semibold">
            {workflowNodeTitle(graph, node.id)}
          </Text>
          <BotWorkflowStepFields
            key={node.id}
            graph={graph}
            node={node}
            agents={controller.agents}
            scope={controller.scope}
            disabled={disabled}
            onChange={changeGraph}
          />
          <SettingsSection>
            <ListActionRow
              icon="lock"
              label={node.locked ? gt`Unlock step` : gt`Lock step`}
              disabled={disabled}
              onPress={() =>
                changeGraph({
                  ...graph,
                  nodes: graph.nodes.map((item) =>
                    item.id === node.id ? { ...item, locked: !item.locked } : item,
                  ),
                })
              }
            />
            <ListActionRow
              icon="trash"
              label={gt`Remove step`}
              tone="danger"
              disabled={disabled || Boolean(node.locked)}
              onPress={() => remove(node.id)}
            />
          </SettingsSection>
        </>
      )}
      {conflict && (
        <Button
          label={gt`Drop my changes and use the new version`}
          tone="danger"
          fullWidth
          disabled={controller.busy}
          onPress={() => controller.setDraft(workflowDraft(conflict))}
        />
      )}
      <Button
        label={gt`Save changes`}
        tone="primary"
        fullWidth
        loading={controller.busy}
        disabled={disabled || Boolean(conflict) || graph === saved}
        onPress={controller.save}
      />
      <Button
        label={gt`Cancel`}
        fullWidth
        disabled={controller.busy}
        onPress={() => {
          if (untouched) {
            controller.setDraft(null);
            return;
          }
          void Dialog.confirm({
            title: gt`Throw away your changes?`,
            confirmText: gt`Throw away`,
            cancelText: gt`Keep editing`,
            destructive: true,
            onConfirm: () => controller.setDraft(null),
          });
        }}
      />
      {place && (
        <Sheet title={gt`Add a step`} onClose={() => setPlace(null)}>
          <ScreenScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="gap-5 px-5 py-4"
          >
            {fits.length > 0 ? (
              <SettingsSection>
                {fits.map((kind) => (
                  <ListActionRow
                    key={kind}
                    label={workflowKindLabel(kind)}
                    description={
                      {
                        prompt: gt`Text you write, handed to the next step`,
                        agent: gt`One of your bots does the work`,
                        llm: gt`Asks a model once, without a bot`,
                        approval: gt`Waits for you to say yes or no`,
                        condition: gt`Splits into a yes path and a no path`,
                        output: gt`Sends you the result`,
                      }[kind]
                    }
                    disabled={disabled}
                    onPress={() => insert(kind)}
                  />
                ))}
              </SettingsSection>
            ) : (
              <Muted>
                <T>No step fits here.</T>
              </Muted>
            )}
          </ScreenScrollView>
        </Sheet>
      )}
    </>
  );
}

function WorkflowConnections({
  graph,
  disabled,
  onChange,
}: {
  graph: OpenbotWorkflowGraph;
  disabled: boolean;
  onChange: (graph: OpenbotWorkflowGraph) => void;
}) {
  const gt = useGT();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [type, setType] = useState("text");
  const [branch, setBranch] = useState<"yes" | "no">("yes");
  const steps = graph.nodes.map((item) => ({
    id: item.id,
    name: workflowNodeTitle(graph, item.id),
  }));
  const splits = graph.nodes.find((item) => item.id === from)?.kind === "condition";
  const next =
    from && to
      ? workflowConnect(graph, {
          id: "new",
          from,
          to,
          type,
          ...(splits ? { branch } : {}),
        })
      : null;
  const types: Readonly<Record<string, string>> = {
    text: gt`Text`,
    image: gt`Picture`,
    file: gt`File`,
  };
  return (
    <>
      {graph.edges.length > 0 && (
        <SettingsSection footer={gt`Tap a connection to remove it.`}>
          {graph.edges.map((edge) => (
            <ListActionRow
              key={edge.id}
              label={`${workflowNodeTitle(graph, edge.from)} → ${workflowNodeTitle(graph, edge.to)}`}
              description={[
                types[edge.type] ?? edge.type,
                edge.branch === "yes" ? gt`Yes` : edge.branch === "no" ? gt`No` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
              disabled={disabled}
              onPress={() =>
                void Dialog.confirm({
                  title: gt`Remove this connection?`,
                  message: gt`Both steps stay.`,
                  confirmText: gt`Remove`,
                  destructive: true,
                  onConfirm: () =>
                    onChange({
                      ...graph,
                      edges: graph.edges.filter((item) => item.id !== edge.id),
                    }),
                })
              }
            />
          ))}
        </SettingsSection>
      )}
      <SettingsSection title={gt`Connect two steps`}>
        <BotMenuRow
          label={gt`From`}
          value={from || null}
          {...(from ? {} : { detail: gt`Choose…` })}
          options={steps}
          disabled={disabled}
          onChange={setFrom}
        />
        <BotMenuRow
          label={gt`To`}
          value={to || null}
          {...(to ? {} : { detail: gt`Choose…` })}
          options={steps.filter((step) => step.id !== from)}
          disabled={disabled}
          onChange={setTo}
        />
        <BotMenuRow
          label={gt`Sends`}
          value={type}
          options={Object.entries(types).map(([id, name]) => ({ id, name }))}
          disabled={disabled}
          onChange={setType}
        />
        {splits && (
          <BotMenuRow
            label={gt`When the answer is`}
            value={branch}
            options={[
              { id: "yes", name: gt`Yes` },
              { id: "no", name: gt`No` },
            ]}
            disabled={disabled}
            onChange={(value) => setBranch(value === "no" ? "no" : "yes")}
          />
        )}
      </SettingsSection>
      {from && to && !next && (
        <Problem>{gt`These steps can’t be connected that way, or already are.`}</Problem>
      )}
      <Button
        label={gt`Connect`}
        tone="primary"
        fullWidth
        disabled={disabled || !next}
        onPress={() => {
          if (!next) return;
          onChange({
            ...next,
            edges: next.edges.map((edge) =>
              edge.id === "new" ? { ...edge, id: Crypto.randomUUID() } : edge,
            ),
          });
          setTo("");
        }}
      />
    </>
  );
}
