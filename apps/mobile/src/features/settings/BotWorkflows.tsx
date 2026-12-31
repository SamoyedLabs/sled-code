import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Crypto from "expo-crypto";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { runStatusText } from "@t3tools/client-runtime/openbot/presentation";
import { Muted, Problem } from "./BotFormParts";
import { BotWorkflowPage } from "./BotWorkflowPage";
import { SettingsSection } from "./components/SettingsSection";
import { useBotWorkflows } from "./useBotWorkflows";
import { T, useGT } from "gt-react-native";

type Props = { environmentId: EnvironmentId; hostId: string };

/** The workflows on one computer. Each opens on its own page. */
export function BotWorkflows(props: Props) {
  return <WorkflowList key={`${props.environmentId}:${props.hostId}`} {...props} />;
}

function WorkflowList({ environmentId, hostId }: Props) {
  const gt = useGT();
  const controller = useBotWorkflows(environmentId, hostId, Crypto.randomUUID);
  const { workflows } = controller;
  return (
    <>
      {controller.selected === null && <Problem>{controller.error}</Problem>}
      {workflows === null && !controller.error && (
        <Muted>
          <T>Loading…</T>
        </Muted>
      )}
      {workflows === null && controller.error && (
        <Button label={gt`Try again`} fullWidth onPress={controller.refresh} />
      )}
      {workflows && (
        <SettingsSection
          footer={gt`A workflow is a set of steps your bots work through in order, with your approval where you want it.`}
        >
          {workflows.map((workflow) => (
            <ListRow
              key={workflow.id}
              label={workflow.title}
              description={
                workflow.steps === 0
                  ? gt`No steps yet`
                  : workflow.steps === 1
                    ? gt`1 step`
                    : gt`${{ count: String(workflow.steps) }} steps`
              }
              {...(workflow.lastRun ? { detail: runStatusText(workflow.lastRun.status) } : {})}
              onPress={() => controller.select(workflow.id)}
            />
          ))}
          <ListActionRow
            icon="plus"
            label={gt`New workflow`}
            loading={controller.busy && controller.selected === null}
            disabled={controller.busy || !controller.canManage}
            onPress={() =>
              void Dialog.prompt({
                title: gt`New workflow`,
                placeholder: gt`Give it a name`,
                initialValue: "",
                confirmText: gt`Create`,
                onConfirm: (title) => {
                  if (title.trim())
                    void controller.act({
                      operation: "workflow.create",
                      title: title.trim().slice(0, 160),
                    });
                },
              })
            }
          />
        </SettingsSection>
      )}
      {controller.selected !== null && (
        <Sheet
          key={controller.selected}
          tall
          title={controller.detail?.summary.title ?? gt`Workflow`}
          dismissDisabled={controller.draft !== null}
          onClose={controller.close}
        >
          <ScreenScrollView
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets
            contentContainerClassName="gap-5 px-5 pb-8 pt-4"
          >
            <BotWorkflowPage controller={controller} />
          </ScreenScrollView>
        </Sheet>
      )}
    </>
  );
}
