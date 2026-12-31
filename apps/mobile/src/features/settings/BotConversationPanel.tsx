import { botSemanticMarkdown } from "../bots/botSemanticMarkdown";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { botQuoteReference } from "@t3tools/client-runtime/openbot/presentation";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { BotIncomingShareEnvironment } from "../sharing/BotIncomingShareEnvironment";
import { BotDictation, useBotDictation } from "./BotDictation";
import { BotResponseBlock } from "./BotResponseBlock";
import { useState } from "react";
import { View } from "react-native";
import * as Crypto from "expo-crypto";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  botMessageSectionLabel,
  botMessageSections,
} from "@t3tools/client-runtime/openbot/presentation";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useBotConversationPanel } from "./useBotConversationPanel";
import { BotConversationQueue } from "./BotConversationQueue";
import { Button } from "../../components/ui/Button";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { T, useGT, useMessages } from "gt-react-native";
type Props = {
  environmentId: EnvironmentId;
  hostId: string;
  agentId: string;
  taskId?: string | null;
};
export function BotConversationPanel(props: Props) {
  return (
    <ConversationBody
      key={JSON.stringify([props.environmentId, props.hostId, props.agentId, props.taskId])}
      {...props}
    />
  );
}
function ConversationBody({ environmentId, hostId, agentId, taskId = null }: Props) {
  const gt = useGT();
  const c = useBotConversationPanel(environmentId, hostId, agentId, taskId, Crypto.randomUUID);
  const markdown = useMarkdownPreviewStyles();
  const voice = useBotDictation(
    JSON.stringify(["bot", environmentId, hostId, agentId, taskId]),
    c.text,
    c.setText,
    c.busy || Boolean(c.fileAttempt) || !c.permission,
  );
  const disabled = c.busy || !c.permission;
  const latest = c.messages.at(-1);
  const older = c.hasOlder && !taskId;
  return (
    <View className="gap-4">
      {c.snapshot?.threadId && (
        <BotIncomingShareEnvironment
          environmentId={environmentId}
          hostId={hostId}
          agentId={agentId}
          threadId={c.snapshot.threadId}
          taskId={taskId}
        />
      )}
      {c.error && (
        <>
          <Text accessibilityRole="alert" className="text-danger-foreground">
            {c.error}
          </Text>
          <Button label={gt`Try again`} tone="secondary" onPress={c.refresh} />
        </>
      )}
      {c.loading && (
        <Text className="text-foreground-muted">
          <T>Loading conversation…</T>
        </Text>
      )}
      {older && (
        <Button
          label={gt`Load older messages`}
          size="compact"
          tone="text"
          disabled={c.busy}
          onPress={() => void c.older()}
        />
      )}
      {c.messages.map((message) => {
        const mine = message.author === "user";
        const sender = mine ? null : message.senderMember?.name;
        const canBranch =
          (message.author === "assistant" || message.author === "agent") &&
          message.status !== "streaming" &&
          !c.snapshot?.activeTurnId;
        const quoted =
          message.replyToMessageId &&
          (c.messages.find((m) => m.id === message.replyToMessageId) ??
            c.references[message.replyToMessageId]);
        return (
          <View
            key={message.id}
            className={
              mine ? "max-w-[85%] self-end rounded-2xl bg-grouped-card px-4 py-2" : "gap-2"
            }
          >
            {sender && (
              <Text textRole="footnote" className="text-foreground-muted">
                {sender}
              </Text>
            )}
            {quoted && (
              <Text textRole="footnote" numberOfLines={2} className="text-foreground-muted">
                {quoted.text.slice(0, 200)}
              </Text>
            )}
            <SelectableMarkdownText
              markdown={botSemanticMarkdown(message.text)}
              textStyle={markdown.nativeTextStyle}
              linkCustomization={(url) => {
                const quote = botQuoteReference(url);
                return quote
                  ? { label: quote.text.replace(/\s+/gu, " "), chip: { tintsIcon: true } }
                  : undefined;
              }}
              onLinkPress={(url) => {
                const quote = botQuoteReference(url);
                if (quote) Dialog.alert(gt`Quoted passage`, quote.text);
                else void tryOpenExternalUrl(url, "markdown-link");
              }}
            />
            {botMessageSections(message)
              .filter(
                (section) =>
                  section.kind !== "questionPrompt" &&
                  !["[]", "{}", "null", ""].includes(section.value.trim()),
              )
              .map((section) => (
                <RichSection key={section.kind} {...section} />
              ))}
            <BotResponseBlock
              key={JSON.stringify([message.id, message.uiBlock])}
              environmentId={environmentId}
              hostId={hostId}
              message={message}
              snapshot={c.snapshot}
              taskId={taskId}
              disabled={disabled}
              respond={c.act}
            />
            <View className={mine ? "self-end" : "self-start"}>
              <Menu
                accessibilityLabel={gt`Message actions`}
                actions={[
                  { id: "reply", title: gt`Reply`, attributes: { disabled } },
                  ...(canBranch
                    ? [{ id: "branch", title: gt`Branch here`, attributes: { disabled } }]
                    : []),
                  ...(taskId
                    ? []
                    : [
                        { id: "react", title: gt`React 👍`, attributes: { disabled } },
                        { id: "clear", title: gt`Clear reaction`, attributes: { disabled } },
                      ]),
                ]}
                onPressAction={({ nativeEvent }) => {
                  const id = nativeEvent.event;
                  if (id === "reply") c.setReply(message.id);
                  else if (id === "branch") void c.branch(message.id);
                  else
                    void c.act({
                      operation: "conversation.react",
                      agentId,
                      messageId: message.id,
                      emoji: id === "react" ? "👍" : null,
                    });
                }}
              >
                <View className="py-1">
                  <SymbolView
                    name="ellipsis"
                    size={18}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </View>
              </Menu>
            </View>
          </View>
        );
      })}
      {latest && (
        <View className="flex-row flex-wrap gap-2">
          <Button
            label={gt`Mark read`}
            size="compact"
            tone="text"
            disabled={disabled}
            onPress={() =>
              void c.act(
                taskId
                  ? {
                      operation: "thread.markRead",
                      agentId,
                      taskId,
                      throughMessageId: latest.id,
                    }
                  : { operation: "conversation.markRead", agentId, throughMessageId: latest.id },
              )
            }
          />
          {!taskId && (
            <Button
              label={gt`Mark unread`}
              size="compact"
              tone="text"
              disabled={disabled}
              onPress={() => void c.act({ operation: "conversation.markUnread", agentId })}
            />
          )}
        </View>
      )}
      <BotConversationQueue controller={c} agentId={agentId} />
      {c.reply && (
        <Button
          label={gt`Cancel reply`}
          size="compact"
          tone="text"
          onPress={() => c.setReply(null)}
        />
      )}
      {c.fileDrafts.length > 0 && (
        <SettingsSection
          title={gt`Files to send`}
          footer={gt`Turn on up to 10 files to send with your next message.`}
        >
          {c.fileDrafts.map((draft) => {
            const selected = c.selectedDraftIds.includes(draft.attachment.id);
            return (
              <SettingsSwitchRow
                key={draft.attachment.id}
                label={draft.attachment.name}
                value={selected}
                disabled={
                  c.busy || Boolean(c.fileAttempt) || (c.selectedDraftIds.length >= 10 && !selected)
                }
                onValueChange={() => c.toggleDraft(draft.attachment.id)}
              />
            );
          })}
        </SettingsSection>
      )}
      <AppTextInput
        editable={!c.fileAttempt && !voice.freezesEditor}
        accessibilityLabel={gt`Message to bot`}
        placeholder={gt`Message…`}
        multiline
        maxLength={100000}
        value={c.text}
        onChangeText={c.setText}
        className="min-h-12 rounded-xl bg-grouped-card p-3"
      />
      <BotDictation voice={voice} disabled={c.busy || Boolean(c.fileAttempt) || !c.permission} />
      <Button
        label={gt`Send`}
        disabled={
          c.busy ||
          voice.blocksSubmission ||
          (c.selectedDraftId ? !c.filePermission : !c.permission || !c.text.trim())
        }
        onPress={() => void c.send()}
      />
      {c.snapshot?.activeTurnId && (
        <Button
          label={gt`Stop`}
          tone="secondary"
          disabled={disabled}
          onPress={() =>
            void c.act(
              taskId
                ? { operation: "task.stop", agentId, taskId }
                : { operation: "conversation.stop", agentId, turnId: c.snapshot!.activeTurnId! },
            )
          }
        />
      )}
    </View>
  );
}
function RichSection({ kind, value }: { kind: string; value: string }) {
  const messages = useMessages();
  const [expanded, setExpanded] = useState(false);
  return (
    <View className="gap-1">
      <Button
        label={messages(botMessageSectionLabel(kind))}
        size="compact"
        tone="text"
        onPress={() => setExpanded(!expanded)}
      />
      {expanded && (
        <Text selectable textRole="footnote" className="text-foreground-muted">
          {value}
        </Text>
      )}
    </View>
  );
}
