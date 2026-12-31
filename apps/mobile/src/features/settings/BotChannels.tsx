import { useState } from "react";
import { Platform, View } from "react-native";
import * as Crypto from "expo-crypto";
import type { OpenbotChannelTask } from "@t3tools/contracts/openbotChannels";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  channelSetVisibleMembers,
  channelTaskActions,
} from "@t3tools/client-runtime/openbot/presentation";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { BotRoutineList } from "../bots/BotRoutineEditor";
import { runStatusText } from "@t3tools/client-runtime/openbot/presentation";
import { BotChannelGrants } from "./BotChannelGrants";
import { Picker } from "./BotConnectionControls";
import { FormField, Muted, Problem } from "./BotFormParts";
import { BotGroupMemory } from "./BotGroupMemory";
import { BotMenuRow, BotSheetRow } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useBotChannels } from "./useBotChannels";
import { T, Var, useGT } from "gt-react-native";

type Props = {
  environmentId: EnvironmentId;
  hostId: string;
  initialChannelId?: string;
  initialTaskId?: string;
  createOnOpen?: boolean;
  onCreated?: (channelId: string, name: string) => void;
  onCancelCreation?: () => void;
  onDeleted?: () => void;
};
type Controller = ReturnType<typeof useBotChannels>;
const NO_LEAD = "none";

/** Group chats: a new one, one group's info, or the list of them all. */
export function BotChannels(props: Props) {
  return <Channels key={`${props.environmentId}:${props.hostId}`} {...props} />;
}

function Channels({
  environmentId,
  hostId,
  initialChannelId,
  initialTaskId,
  createOnOpen,
  onCreated,
  onCancelCreation,
  onDeleted,
}: Props) {
  const gt = useGT();
  const controller = useBotChannels(environmentId, hostId, Crypto.randomUUID, initialChannelId, {
    createOnOpen,
    onCreated,
  });
  const [archived, setArchived] = useState(false);
  const { channel, channels, selected } = controller;
  if (createOnOpen)
    return (
      <View className="gap-5">
        <Problem>{controller.error}</Problem>
        <GroupForm controller={controller} onCancel={onCancelCreation} />
      </View>
    );
  if (selected !== null)
    return (
      <View className="gap-6">
        {initialChannelId === undefined && (
          <SettingsSection>
            <ListActionRow
              icon="chevron.left"
              label={gt`All groups`}
              onPress={controller.deselect}
            />
          </SettingsSection>
        )}
        {channel ? (
          <GroupInfo
            environmentId={environmentId}
            hostId={hostId}
            controller={controller}
            channel={channel}
            initialTaskId={initialTaskId}
            onDeleted={onDeleted}
          />
        ) : controller.error ? (
          <>
            <Problem>{controller.error}</Problem>
            <Button label={gt`Try again`} fullWidth onPress={controller.refresh} />
          </>
        ) : (
          <Muted>
            <T>Loading…</T>
          </Muted>
        )}
      </View>
    );
  const shown = channels?.filter((item) => item.archived === archived) ?? [];
  const hasArchived = channels?.some((item) => item.archived) ?? false;
  return (
    <View className="gap-6">
      <Problem>{controller.error}</Problem>
      {controller.edit && (
        <Sheet tall title={gt`New group`} onClose={() => controller.setEdit(null)}>
          <GroupFormPage controller={controller} />
        </Sheet>
      )}
      {channels === null && !controller.error && (
        <Muted>
          <T>Loading…</T>
        </Muted>
      )}
      <SettingsSection footer={gt`Bots in a group share one chat and can hand work to each other.`}>
        {shown.map((item) => (
          <ListRow
            key={item.id}
            label={item.title || item.name}
            {...(item.activeTasks > 0
              ? { detail: gt`Working` }
              : item.unreadCount > 0
                ? { detail: gt`${{ count: String(item.unreadCount) }} new` }
                : {})}
            onPress={() => controller.select(item.id)}
          />
        ))}
        {archived && shown.length === 0 && (
          <ListRowLayout label={gt`No archived groups`} disabled />
        )}
        {!archived && (
          <ListActionRow
            icon="plus"
            label={gt`New group`}
            disabled={controller.busy || !controller.canManage}
            onPress={controller.create}
          />
        )}
      </SettingsSection>
      {(hasArchived || archived) && (
        <SettingsSection>
          <SettingsSwitchRow
            label={gt`Show archived`}
            value={archived}
            onValueChange={setArchived}
          />
        </SettingsSection>
      )}
    </View>
  );
}

function GroupFormPage({ controller }: { controller: Controller }) {
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="always"
      keyboardDismissMode="interactive"
      automaticallyAdjustKeyboardInsets
      contentContainerClassName="gap-5 px-5 pb-8 pt-4"
    >
      <Problem>{controller.error}</Problem>
      <GroupForm controller={controller} />
    </ScreenScrollView>
  );
}

function GroupForm({
  controller,
  onCancel,
}: {
  controller: Controller;
  onCancel?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { edit } = controller;
  if (!edit) return null;
  const visible = new Set(controller.agents.map((agent) => agent.id));
  const members = new Set(edit.value.members.map((member) => member.agentId));
  const hidden = edit.value.members.filter((member) => !visible.has(member.agentId)).length;
  const disabled = controller.busy || !controller.canManage;
  const patch = (value: Partial<typeof edit.value>) =>
    controller.setEdit({ ...edit, value: { ...edit.value, ...value } });
  return (
    <>
      <FormField
        label={gt`Name`}
        value={edit.value.name}
        maxLength={80}
        editable={!disabled}
        onChangeText={(name) => patch({ name })}
      />
      <SettingsSection
        title={gt`Bots`}
        {...(hidden > 0
          ? { footer: gt`${{ count: String(hidden) }} more in this group can’t be shown here.` }
          : {})}
      >
        {controller.agents.map((agent) => (
          <SettingsSwitchRow
            key={agent.id}
            label={agent.name}
            value={members.has(agent.id)}
            disabled={disabled}
            onValueChange={(checked) =>
              controller.setEdit(
                channelSetVisibleMembers(
                  edit,
                  visible,
                  checked ? [...members, agent.id] : [...members].filter((id) => id !== agent.id),
                ),
              )
            }
          />
        ))}
      </SettingsSection>
      <SettingsSection footer={gt`The lead answers when you don’t mention a bot by name.`}>
        <BotMenuRow
          label={gt`Lead`}
          value={edit.value.leadAgentId ?? NO_LEAD}
          options={[
            { id: NO_LEAD, name: gt`No lead` },
            ...edit.value.members.map((member) => ({
              id: member.agentId,
              name:
                controller.agents.find((agent) => agent.id === member.agentId)?.name ??
                gt`Hidden bot`,
            })),
          ]}
          disabled={disabled}
          onChange={(id) => patch({ leadAgentId: id === NO_LEAD ? null : id })}
        />
      </SettingsSection>
      <FormField
        label={gt`What the group is for (optional)`}
        value={edit.value.title}
        maxLength={120}
        editable={!disabled}
        onChangeText={(title) => patch({ title })}
      />
      <FormField
        label={gt`Instructions for every bot in it (optional)`}
        value={edit.value.instructions}
        multiline
        maxLength={2_000}
        editable={!disabled}
        onChangeText={(instructions) => patch({ instructions })}
      />
      {controller.conflict && (
        <Problem>{gt`Someone else changed this group. Cancel and open it again.`}</Problem>
      )}
      <Button
        label={edit.update ? gt`Save` : gt`Create group`}
        tone="primary"
        fullWidth
        loading={controller.busy}
        disabled={disabled || controller.conflict || !edit.value.name.trim() || members.size === 0}
        onPress={controller.save}
      />
      <Button
        label={gt`Cancel`}
        fullWidth
        disabled={controller.busy}
        onPress={onCancel ?? (() => controller.setEdit(null))}
      />
    </>
  );
}

function GroupInfo({
  environmentId,
  hostId,
  controller,
  channel,
  initialTaskId,
  onDeleted,
}: {
  environmentId: EnvironmentId;
  hostId: string;
  controller: Controller;
  channel: NonNullable<Controller["channel"]>;
  initialTaskId?: string | undefined;
  onDeleted?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [taskLimit, setTaskLimit] = useState(10);
  const members = channel.members.flatMap((member) => {
    const agent = controller.agents.find((row) => row.id === member.agentId);
    return agent ? [{ id: agent.id, name: agent.name }] : [];
  });
  const tasks = [...controller.tasks].sort(
    (left, right) => Number(right.id === initialTaskId) - Number(left.id === initialTaskId),
  );
  const disabled = controller.busy || !controller.canOperate;
  return (
    <>
      <Problem>{controller.error}</Problem>
      {controller.notice && <Muted>{controller.notice}</Muted>}
      <SettingsSection
        title={channel.archived ? gt`${{ name: channel.name }} · Archived` : channel.name}
        {...(channel.title ? { footer: channel.title } : {})}
      >
        {members.map((member) => (
          <ListRowLayout
            key={member.id}
            label={member.name}
            {...(member.id === channel.leadAgentId ? { detail: gt`Lead` } : {})}
          />
        ))}
        <ListActionRow
          icon="pencil"
          label={gt`Edit group`}
          disabled={controller.busy || !controller.canManage}
          onPress={controller.editSettings}
        />
      </SettingsSection>
      {controller.edit && (
        <Sheet tall title={gt`Edit group`} onClose={() => controller.setEdit(null)}>
          <GroupFormPage controller={controller} />
        </Sheet>
      )}
      <SettingsSection>
        <BotSheetRow icon="brain" label={gt`Shared memory`}>
          <BotGroupMemory environmentId={environmentId} hostId={hostId} channelId={channel.id} />
        </BotSheetRow>
        <BotSheetRow icon="calendar.badge.clock" label={gt`Routines`}>
          <BotRoutineList
            environmentId={environmentId}
            hostId={hostId}
            owner={{ kind: "channel", id: channel.id }}
          />
        </BotSheetRow>
        {members.length > 0 && (
          <BotSheetRow
            icon="chevron.left.forwardslash.chevron.right"
            label={gt`Coding while you’re away`}
          >
            <BotChannelGrants
              environmentId={environmentId}
              hostId={hostId}
              channelId={channel.id}
              bots={[...members].sort(
                (left, right) =>
                  Number(right.id === channel.leadAgentId) -
                  Number(left.id === channel.leadAgentId),
              )}
            />
          </BotSheetRow>
        )}
      </SettingsSection>
      {Platform.OS !== "ios" && (
        <GroupMessages controller={controller} channel={channel} members={members} />
      )}
      {tasks.length > 0 && (
        <SettingsSection title={gt`Tasks`}>
          {tasks.slice(0, taskLimit).map((task) => (
            <GroupTask
              key={task.id}
              controller={controller}
              channel={channel}
              members={members}
              task={task}
            />
          ))}
          {tasks.length > taskLimit && (
            <ListActionRow
              icon="chevron.down"
              label={gt`Show more`}
              onPress={() => setTaskLimit(taskLimit + 25)}
            />
          )}
        </SettingsSection>
      )}
      <SettingsSection>
        {channel.archived ? (
          <ListActionRow
            icon="tray.and.arrow.up"
            label={gt`Restore group`}
            disabled={controller.busy || !controller.canSettings}
            onPress={() =>
              void controller.act({ operation: "channel.restore", channelId: channel.id })
            }
          />
        ) : (
          <ListActionRow
            icon="archivebox"
            label={gt`Archive group`}
            disabled={disabled}
            onPress={() =>
              void Dialog.confirm({
                title: gt`Archive this group?`,
                message: gt`Work in progress is paused. You can restore the group later.`,
                confirmText: gt`Archive`,
                onConfirm: () =>
                  void controller.act({ operation: "channel.archive", channelId: channel.id }),
              })
            }
          />
        )}
        <ListActionRow
          icon="trash"
          label={gt`Delete group`}
          tone="danger"
          disabled={disabled}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Delete this group?`,
              message: gt`Its chat is deleted and work in progress stops. The bots stay.`,
              confirmText: gt`Delete`,
              destructive: true,
              onConfirm: () =>
                void controller
                  .act({ operation: "channel.delete", channelId: channel.id })
                  .then((deleted) => {
                    if (deleted) onDeleted?.();
                  }),
            })
          }
        />
      </SettingsSection>
    </>
  );
}

function GroupTask({
  controller,
  channel,
  members,
  task,
}: {
  controller: Controller;
  channel: NonNullable<Controller["channel"]>;
  members: readonly { id: string; name: string }[];
  task: OpenbotChannelTask;
}) {
  const gt = useGT();
  const actions = channelTaskActions(task.state, channel.archived);
  const disabled = controller.busy || !controller.canOperate;
  const owner = task.ownerAgentId
    ? (controller.agents.find((agent) => agent.id === task.ownerAgentId)?.name ?? gt`Hidden bot`)
    : gt`No bot yet`;
  const act = (
    operation: "channel.stop" | "channel.resume" | "channel.cancel" | "channel.reassign",
    recipientAgentId: string | null = null,
  ) => void controller.act({ operation, channelId: channel.id, taskId: task.id, recipientAgentId });
  const facts = [
    owner,
    task.dependencies.length > 0
      ? task.dependencies.length === 1
        ? gt`Waits for 1 other task`
        : gt`Waits for ${{ count: String(task.dependencies.length) }} other tasks`
      : null,
    task.error,
  ].filter(Boolean);
  return (
    <BotSheetRow
      label={task.instruction}
      title={gt`Task`}
      description={facts.join(" · ")}
      detail={runStatusText(task.state)}
    >
      <Problem>{controller.error}</Problem>
      <SettingsSection>
        <ListRowLayout label={owner} detail={runStatusText(task.state)} />
      </SettingsSection>
      <Text selectable className="px-2">
        {task.instruction}
      </Text>
      <Problem>{task.error}</Problem>
      {actions.length > 0 && (
        <SettingsSection>
          {actions.includes("stop") && (
            <ListActionRow
              icon="pause.fill"
              label={gt`Pause`}
              disabled={disabled}
              onPress={() => act("channel.stop")}
            />
          )}
          {actions.includes("resume") && (
            <ListActionRow
              icon="play.fill"
              label={gt`Continue`}
              disabled={disabled}
              onPress={() => act("channel.resume")}
            />
          )}
          {actions.includes("reassign") && (
            <BotMenuRow
              icon="person.crop.circle"
              label={gt`Give to another bot`}
              value={task.ownerAgentId}
              detail=""
              options={members.filter((member) => member.id !== task.ownerAgentId)}
              disabled={disabled}
              onChange={(id) => act("channel.reassign", id)}
            />
          )}
          {actions.includes("cancel") && (
            <ListActionRow
              icon="xmark"
              label={gt`Cancel task`}
              tone="danger"
              disabled={disabled}
              onPress={() =>
                void Dialog.confirm({
                  title: gt`Cancel this task?`,
                  message: gt`Work it handed to other bots is cancelled too. The chat stays.`,
                  confirmText: gt`Cancel task`,
                  cancelText: gt`Keep it`,
                  destructive: true,
                  onConfirm: () => act("channel.cancel"),
                })
              }
            />
          )}
        </SettingsSection>
      )}
    </BotSheetRow>
  );
}

/** The group's chat for platforms without the native group chat. */
function GroupMessages({
  controller,
  channel,
  members,
}: {
  controller: Controller;
  channel: NonNullable<Controller["channel"]>;
  members: readonly { id: string; name: string }[];
}) {
  const gt = useGT();
  const [messageLimit, setMessageLimit] = useState(50);
  const disabled = controller.busy || !controller.canOperate;
  return (
    <View className="gap-3">
      <Button
        label={gt`Mark as read`}
        disabled={controller.busy || !controller.canSettings}
        onPress={() =>
          void controller.act({
            operation: "channel.markRead",
            channelId: channel.id,
            throughSequence: controller.throughSequence,
          })
        }
      />
      <Button
        label={gt`Older messages`}
        disabled={
          controller.busy ||
          (controller.messages.length <= messageLimit && controller.olderCursor === null)
        }
        onPress={() => {
          if (controller.messages.length <= messageLimit) void controller.older();
          setMessageLimit(messageLimit + 100);
        }}
      />
      {controller.messages.slice(-messageLimit).map((message) => (
        <View key={message.id} className="gap-1">
          <Text className="text-foreground-muted">
            {message.author.name} · {message.message.status}
            {message.superseded ? gt` · earlier attempt` : ""}
          </Text>
          <Text selectable>{message.message.text}</Text>
          {message.message.attachments?.map((attachment) => (
            <Text key={attachment.id} className="text-foreground-muted">
              <T>
                File: <Var>{attachment.name}</Var>
              </T>
            </Text>
          ))}
          <Button
            label={gt`Reply`}
            disabled={disabled || channel.archived || Boolean(controller.edit)}
            onPress={() => controller.setReply(message.id)}
          />
        </View>
      ))}
      {controller.reply && (
        <View className="gap-2">
          <Text className="text-foreground-muted">
            <T>
              Replying to:<Var> </Var>
              <Var>
                {controller.messages
                  .find((message) => message.id === controller.reply)
                  ?.message.text.slice(0, 160) ?? gt`an earlier message`}
              </Var>
            </T>
          </Text>
          <Button label={gt`Clear reply`} onPress={() => controller.setReply(null)} />
        </View>
      )}
      <Picker
        label={gt`Send to`}
        value={controller.recipient ?? NO_LEAD}
        options={[{ id: NO_LEAD, name: gt`Lead or @mentions` }, ...members]}
        disabled={disabled || channel.archived || Boolean(controller.edit)}
        onChange={(id) => controller.setRecipient(id === NO_LEAD ? null : id)}
      />
      <FormField
        label={gt`Message`}
        value={controller.text}
        multiline
        maxLength={100_000}
        editable={!disabled && !channel.archived && !controller.edit}
        onChangeText={controller.setText}
      />
      <Button
        label={gt`Send`}
        disabled={
          disabled || channel.archived || Boolean(controller.edit) || !controller.text.trim()
        }
        onPress={() => void controller.send()}
      />
    </View>
  );
}
