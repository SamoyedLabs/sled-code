import { StackActions, useNavigation } from "@react-navigation/native";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  botViewRequest,
  memoryViews,
  taskStatusLabel,
  taskViews,
} from "@t3tools/client-runtime/openbot/presentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { OpenbotAdminRequest, OpenbotWriteRequest } from "@t3tools/contracts/openbotApi";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { randomUUID } from "expo-crypto";
import { T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Platform, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAttention } from "../settings/BotAttention";
import { BotCodingPolicy } from "../settings/BotCodingPolicy";
import { BotAccessRow, BotInstructions } from "../settings/BotConfiguration";
import { BotConversationPanel } from "../settings/BotConversationPanel";
import { BotFiles } from "../settings/BotFiles";
import { FormField, Problem } from "../settings/BotFormParts";
import { BotMemoryList } from "../settings/BotMemoryList";
import { BotModelRow } from "../settings/BotProviderSettings";
import { BotSettingsEnvironment } from "../settings/BotSettingsEnvironment";
import { BotSheetRow } from "../settings/BotSheetRow";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { BotRoutineList } from "./BotRoutineEditor";
import { deletedBotIdsAtom } from "./deletedBots";

type Scope = { environmentId: EnvironmentId; hostId: string; agentId: string };

/** Everything about one bot. Things shared by every bot on a computer belong in Bot settings. */
export function BotDetail({
  environmentId,
  agentId,
  name,
  hostId,
}: {
  environmentId: EnvironmentId;
  agentId: string;
  name: string;
  hostId?: string;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const host = useEnvironmentQuery(openbot.status({ environmentId, input: {} }));
  if (!hostId || host.data?.state !== "ready" || host.data.hostId !== hostId)
    return (
      <SettingsScreen title={name}>
        <View className="gap-3 p-5">
          <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
            {host.isPending && !host.data
              ? gt`Loading…`
              : (host.error ?? gt`This bot’s computer isn’t connected.`)}
          </Text>
          {!host.isPending && (
            <Button label={gt`Try again`} tone="secondary" onPress={host.refresh} />
          )}
        </View>
      </SettingsScreen>
    );
  const scope = { environmentId, hostId, agentId };
  return (
    <SettingsScreen title={name}>
      <ScreenScrollView
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 py-4"
      >
        <BotAttention environmentId={environmentId} agentId={agentId} onlyWaiting />
        <SettingsSection>
          {Platform.OS === "ios" ? (
            <ListRow
              icon="bubble.left.and.bubble.right"
              label={gt`Threads`}
              onPress={() => navigation.navigate("BotThreads", { ...scope, name })}
            />
          ) : (
            <>
              <BotSheetRow icon="text.bubble" label={gt`Chat`}>
                <BotConversationPanel {...scope} />
              </BotSheetRow>
              <BotSheetRow icon="bubble.left.and.bubble.right" label={gt`Threads`}>
                <BotThreadsPanel {...scope} />
              </BotSheetRow>
            </>
          )}
          <BotSheetRow icon="calendar.badge.clock" label={gt`Routines`}>
            <BotRoutinesPanel {...scope} />
          </BotSheetRow>
          <BotSheetRow icon="brain" label={gt`Memory`}>
            <BotMemoryPanel {...scope} />
          </BotSheetRow>
          <BotSheetRow icon="folder" label={gt`Files`}>
            <BotFiles {...scope} />
          </BotSheetRow>
          <ListRow
            icon="globe"
            label={gt`Browser`}
            onPress={() => navigation.navigate("BotBrowser", scope)}
          />
        </SettingsSection>
        <SettingsSection title={gt`Settings`}>
          <BotModelRow {...scope} />
          <BotAccessRow {...scope} />
          <BotSheetRow icon="doc.text" label={gt`Instructions`}>
            <BotInstructions {...scope} />
          </BotSheetRow>
          <BotSheetRow icon="chevron.left.forwardslash.chevron.right" label={gt`Coding work`}>
            <BotCodingWork {...scope} />
          </BotSheetRow>
          <BotSheetRow icon="slider.horizontal.3" label={gt`More settings`}>
            <BotSettingsEnvironment {...scope} />
          </BotSheetRow>
        </SettingsSection>
        <DeleteBot {...scope} />
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function DeleteBot({ environmentId, hostId, agentId }: Scope) {
  const gt = useGT();
  const navigation = useNavigation();
  const setDeletedBotIds = useAtomSet(deletedBotIdsAtom);
  const { canAdmin, busy, error, change } = useBotRequests({ environmentId, hostId });
  return (
    <View className="gap-2">
      <SettingsSection>
        <ListActionRow
          icon="trash"
          label={gt`Delete bot`}
          tone="danger"
          loading={busy}
          disabled={!canAdmin}
          onPress={() =>
            Dialog.confirm({
              title: gt`Delete bot?`,
              message: gt`This deletes the bot and its conversations.`,
              confirmText: gt`Delete bot`,
              destructive: true,
              onConfirm: () =>
                void change({ operation: "agent.delete", agentId }).then((deleted) => {
                  if (!deleted) return;
                  setDeletedBotIds((ids) => new Set(ids).add(agentId));
                  navigation.goBack();
                }),
            })
          }
        />
      </SettingsSection>
      <Problem>{error}</Problem>
    </View>
  );
}

function useBotRequests({ environmentId, hostId }: Omit<Scope, "agentId">) {
  const canWrite = useAtomValue(openbot.writeToHost.permissionAtom(environmentId));
  const canAdmin = useAtomValue(openbot.adminToHost.permissionAtom(environmentId));
  const write = useAtomCommand(openbot.writeToHost, { reportFailure: false });
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settle = async (request: () => ReturnType<typeof admin> | ReturnType<typeof write>) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    const result = await request();
    if (result._tag === "Failure") setError(String(squashAtomCommandFailure(result)));
    setBusy(false);
    return result._tag === "Success";
  };
  const send = (request: OpenbotWriteRequest) =>
    settle(() => write({ environmentId, input: { hostId, request } }));
  const change = (request: OpenbotAdminRequest) =>
    settle(() => admin({ environmentId, input: { hostId, request } }));
  return { canWrite, canAdmin, busy, error, send, change };
}

/** One list of things a bot keeps, or why it can't be shown. */
function ListState({
  query,
  loaded,
  empty,
}: {
  query: {
    readonly error: string | null;
    readonly isPending: boolean;
    readonly refresh: () => void;
  };
  loaded: readonly unknown[] | null;
  empty: string;
}) {
  const gt = useGT();
  if (loaded?.length) return <Problem>{query.error}</Problem>;
  if (loaded && !query.error) return <Text className="text-foreground-muted">{empty}</Text>;
  if (query.isPending)
    return (
      <Text className="text-foreground-muted">
        <T>Loading…</T>
      </Text>
    );
  return (
    <>
      <Problem>
        {query.error ?? gt`This computer’s bots need an update before this can show.`}
      </Problem>
      <Button label={gt`Try again`} fullWidth onPress={query.refresh} />
    </>
  );
}

export function BotThreadsPanel({ initialTaskId, ...scope }: Scope & { initialTaskId?: string }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, agentId } = scope;
  const [taskId, setTaskId] = useState<string | null>(initialTaskId ?? null);
  const [text, setText] = useState("");
  const query = useEnvironmentQuery(
    openbot.read({ environmentId, input: botViewRequest(agentId, "task", null) }),
  );
  const tasks = taskViews(query.data);
  const { canWrite, busy, error, send } = useBotRequests(scope);
  const attempt = useRef<{ text: string; id: string } | null>(null);
  // Sending the same text again after a failure must not start a second thread.
  const messageIdFor = (value: string) => {
    if (attempt.current?.text !== value) attempt.current = { text: value, id: randomUUID() };
    return attempt.current.id;
  };
  const task = tasks?.find((row) => row.id === taskId);
  const act = async (request: OpenbotWriteRequest) => {
    const done = await send(request);
    if (done) query.refresh();
    return done;
  };
  if (taskId)
    return (
      <>
        <SettingsSection>
          <ListActionRow
            icon="chevron.left"
            label={gt`All threads`}
            onPress={() => setTaskId(null)}
          />
          {task?.state === "running" && (
            <ListActionRow
              icon="stop.fill"
              label={gt`Stop`}
              disabled={busy || !canWrite}
              onPress={() => void act({ operation: "task.stop", agentId, taskId })}
            />
          )}
          {task && (
            <ListActionRow
              icon="archivebox"
              label={task.state === "closed" ? gt`Reopen thread` : gt`Archive thread`}
              disabled={busy || !canWrite}
              onPress={() =>
                void act({
                  operation: task.state === "closed" ? "task.reopen" : "task.close",
                  agentId,
                  taskId,
                })
              }
            />
          )}
        </SettingsSection>
        <Problem>{error}</Problem>
        <BotConversationPanel {...scope} taskId={taskId} />
      </>
    );
  return (
    <>
      <Problem>{error}</Problem>
      <ListState query={query} loaded={tasks} empty={gt`No threads yet`} />
      {tasks && tasks.length > 0 && (
        <SettingsSection>
          {tasks.map((row) => (
            <ListRow
              key={row.id}
              label={row.title || gt`Untitled thread`}
              detail={m(taskStatusLabel(row))}
              onPress={() => setTaskId(row.id)}
            />
          ))}
        </SettingsSection>
      )}
      <Composer
        label={gt`New thread`}
        action={gt`Start thread`}
        value={text}
        maxLength={100_000}
        disabled={busy || !canWrite}
        onChange={setText}
        onSubmit={() =>
          void act({
            operation: "task.start",
            agentId,
            text: text.trim(),
            clientMessageId: messageIdFor(text.trim()),
          }).then((done) => {
            if (!done) return;
            attempt.current = null;
            setText("");
          })
        }
      />
    </>
  );
}

function BotMemoryPanel(scope: Scope) {
  const gt = useGT();
  const { environmentId, agentId } = scope;
  const query = useEnvironmentQuery(
    openbot.read({ environmentId, input: botViewRequest(agentId, "memory", null) }),
  );
  const { canAdmin, busy, error, change } = useBotRequests(scope);
  const act = async (request: OpenbotAdminRequest) => {
    const done = await change(request);
    if (done) query.refresh();
    return done;
  };
  return (
    <BotMemoryList
      memories={memoryViews(query.data)}
      loadError={query.error}
      error={error}
      empty={gt`Nothing saved yet. Add something this bot should remember.`}
      disabled={busy || !canAdmin}
      onRetry={query.refresh}
      onAdd={(text) => act({ operation: "memory.create", agentId, text })}
      onSave={(memoryId, text) => act({ operation: "memory.update", agentId, memoryId, text })}
      onDelete={(memoryId) => act({ operation: "memory.delete", agentId, memoryId })}
    />
  );
}

export function BotRoutinesPanel({ environmentId, hostId, agentId }: Scope) {
  return (
    <BotRoutineList
      environmentId={environmentId}
      hostId={hostId}
      owner={{ kind: "agent", id: agentId }}
    />
  );
}

function BotCodingWork(scope: Scope) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, hostId, agentId } = scope;
  const coding = useEnvironmentQuery(
    openbot.codingTasks({ environmentId, input: { hostId, agentId } }),
  );
  return (
    <>
      <BotCodingPolicy {...scope} />
      <Problem>{coding.error}</Problem>
      {coding.data && coding.data.length > 0 && (
        <SettingsSection title={gt`Work it sent to Sled`}>
          {coding.data.map((task) => (
            <ListRow
              key={`${task.origin.taskId}:${task.operationId}`}
              label={gt`Coding thread`}
              detail={task.state}
              description={
                task.pendingRequestIds.length > 0
                  ? gt`This thread needs your input.`
                  : task.delivery?.state === "pending"
                    ? gt`The result is on its way to the bot.`
                    : task.delivery?.state === "reconciliation-required"
                      ? gt`Check whether the bot got the result before it is sent again.`
                      : (task.result ?? undefined)
              }
              onPress={() =>
                navigation.dispatch(
                  StackActions.push("Thread", { environmentId, threadId: task.threadId }),
                )
              }
            />
          ))}
        </SettingsSection>
      )}
    </>
  );
}

function Composer({
  label,
  action,
  value,
  maxLength,
  disabled,
  onChange,
  onSubmit,
}: {
  label: string;
  action: string;
  value: string;
  maxLength: number;
  disabled: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  return (
    <View className="gap-3">
      <FormField
        label={label}
        value={value}
        onChangeText={onChange}
        multiline
        maxLength={maxLength}
      />
      <Button
        label={action}
        tone="primary"
        fullWidth
        disabled={disabled || !value.trim()}
        onPress={onSubmit}
      />
    </View>
  );
}
