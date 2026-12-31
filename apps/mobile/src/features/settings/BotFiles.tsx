import { useAtomValue } from "@effect/atom-react";
import type { OpenbotAgentFileSource, OpenbotFileTarget } from "@t3tools/contracts/openbotFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { channelPage, channelList, taskViews } from "@t3tools/client-runtime/openbot/presentation";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useRef, useState } from "react";
import { View } from "react-native";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Menu } from "../../components/ui/Menu";
import { BotMenuRow } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { downloadAndShareAttachment } from "../../lib/attachmentDownload";
import { refreshAssetUrl } from "../../state/assets";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useBotFileUpload } from "./useBotFileUpload";
import { T, useGT } from "gt-react-native";

type Props = { environmentId: EnvironmentId; hostId: string; agentId: string };
export function BotFiles(props: Props) {
  return <FilesPanel key={JSON.stringify(props)} {...props} />;
}
function FilesPanel({ environmentId, hostId, agentId }: Props) {
  const gt = useGT();
  const scope = { hostId, agentId };
  const [path, setPath] = useState(".");
  const [visible, setVisible] = useState(25);
  const [showHidden, setShowHidden] = useState(false);
  const [visibleSearch, setVisibleSearch] = useState(25);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [cursors, setCursors] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [channelBefore, setChannelBefore] = useState<number | undefined>(undefined);
  const [target, setTarget] = useState<OpenbotFileTarget>({ kind: "main" });
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const workspace = useEnvironmentQuery(
    openbot.fileWorkspace({ environmentId, input: { ...scope, path } }),
  );
  const search = useEnvironmentQuery(
    submitted === null
      ? null
      : openbot.fileSearch({
          environmentId,
          input: {
            hostId,
            query: submitted,
            ...(target.kind === "task" ? { agentId, taskId: target.taskId } : {}),
            ...(cursors.at(-1) ? { cursor: cursors.at(-1)! } : {}),
          },
        }),
  );
  const drafts = useEnvironmentQuery(openbot.fileDrafts({ environmentId, input: scope }));
  const taskQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "task.list", agentId } },
    }),
  );
  const channelQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "channel.list" } },
    }),
  );
  const channelFilesQuery = useEnvironmentQuery(
    target.kind === "channel"
      ? openbot.readFromHost({
          environmentId,
          input: {
            hostId,
            request: {
              operation: "channel.read",
              channelId: target.channelId,
              ...(channelBefore === undefined ? {} : { beforeSequence: channelBefore }),
            },
          },
        })
      : null,
  );
  const channelFiles = channelPage(channelFilesQuery.data);
  const channels = channelList(channelQuery.data)?.filter(
    (channel) => !channel.archived && channel.members.some((member) => member.agentId === agentId),
  );
  const tasks = taskViews(taskQuery.data);
  const targetClosed =
    target.kind === "task" &&
    tasks?.some((task) => task.id === target.taskId && task.state === "closed") === true;
  const targetValue =
    target.kind === "channel"
      ? `channel:${target.channelId}`
      : target.kind === "task"
        ? `task:${target.taskId}`
        : target.kind;
  const targetLabel =
    target.kind === "main"
      ? gt`Main chat`
      : target.kind === "new-task"
        ? gt`New thread`
        : target.kind === "channel"
          ? (channels?.find((channel) => channel.id === target.channelId)?.name ?? target.channelId)
          : (tasks?.find((task) => task.id === target.taskId)?.title ?? target.taskId);
  const selectTarget = (value: string) => {
    if (value === "main" || value === "new-task") setTarget({ kind: value });
    else if (value.startsWith("channel:")) {
      const channelId = value.slice("channel:".length);
      if (!channels?.some((channel) => channel.id === channelId)) return;
      setTarget({ kind: "channel", channelId });
    } else {
      const taskId = value.slice("task:".length);
      if (!value.startsWith("task:") || !tasks?.some((task) => task.id === taskId)) return;
      setTarget({ kind: "task", taskId });
    }
    setSubmitted(null);
    setCursors([]);
    setChannelBefore(undefined);
  };
  const canRead = useAtomValue(openbot.fileMaterialize.permissionAtom(environmentId));
  const fileUpload = useBotFileUpload(environmentId, hostId);
  const canUpload = fileUpload.canUpload;
  const canSend = useAtomValue(openbot.fileSendDraft.permissionAtom(environmentId));
  const materialize = useAtomCommand(openbot.fileMaterialize, { reportFailure: false });
  const send = useAtomCommand(openbot.fileSendDraft, { reportFailure: false });
  const discard = useAtomCommand(openbot.fileDiscardDraft, { reportFailure: false });
  const act = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const result = await settlePromise(action);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setError(cause instanceof Error ? cause.message : gt`Couldn’t move this file. Try again.`);
    }
    lock.current = false;
    setBusy(false);
    drafts.refresh();
    taskQuery.refresh();
  };
  const open = (source: OpenbotAgentFileSource, sourceAgentId: string, save: boolean) =>
    act(async () => {
      const result = await materialize({
        environmentId,
        input: { hostId, agentId: sourceAgentId, source },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      const file = result.value;
      const resource = {
        _tag: "attachment" as const,
        attachmentId: file.attachmentId,
        fileName: file.name,
        mimeType: file.mimeType,
        disposition: "inline" as const,
      };
      if (!save) {
        setPreview({
          environmentId,
          resource,
          name: file.name,
          mimeType: file.mimeType,
          kind: file.mimeType.startsWith("image/")
            ? "image"
            : file.mimeType === "application/pdf"
              ? "pdf"
              : "document",
        });
        return;
      }
      const signal = new AbortController().signal;
      const url = await refreshAssetUrl(
        environmentId,
        { ...resource, disposition: "attachment" },
        signal,
      );
      if (!url) throw new Error("Reconnect to this environment and try again.");
      await downloadAndShareAttachment({
        url,
        attachment: { name: file.name, mimeType: file.mimeType },
        signal,
      });
    });
  const pick = () =>
    act(async () => {
      await fileUpload.pick(agentId, "files");
    });
  const folder = workspace.data;
  // The bot's own setup lives in dot files; they only get in the way of the files people look for.
  const entries = folder?.entries.filter((entry) => showHidden || !entry.name.startsWith("."));
  const hiddenCount = (folder?.entries.length ?? 0) - (entries?.length ?? 0);
  const searchNow = () => {
    setSubmitted(query);
    setCursors([]);
    setVisibleSearch(25);
  };
  const actions = (source: OpenbotAgentFileSource, owner = agentId) => ({
    disabled: busy || !canRead,
    onOpen: (save: boolean) => void open(source, owner, save),
  });
  return (
    <View className="gap-6">
      <SettingsSection
        title={path === "." ? gt`Bot’s folder` : path}
        {...(folder?.truncated
          ? { footer: gt`Only the first 500 items are shown. Open a folder to see fewer.` }
          : {})}
      >
        {folder?.parentPath && (
          <ListActionRow
            icon="chevron.left"
            label={gt`Back`}
            disabled={busy}
            onPress={() => {
              setPath(folder.parentPath!);
              setVisible(25);
            }}
          />
        )}
        {!entries?.length && (
          <Text accessibilityLiveRegion="polite" className="p-4 text-foreground-muted">
            {workspace.isPending ? gt`Loading files…` : gt`No files in this folder.`}
          </Text>
        )}
        {entries?.slice(0, visible).map((entry) =>
          entry.kind === "directory" ? (
            <ListRow
              key={entry.path}
              icon="folder"
              label={entry.name}
              disabled={busy}
              onPress={() => {
                setPath(entry.path);
                setVisible(25);
              }}
            />
          ) : (
            <FileRow
              key={entry.path}
              name={entry.name}
              detail={formatAttachmentSize(entry.size)}
              {...actions({ kind: "workspace", path: entry.path })}
            />
          ),
        )}
        {(entries?.length ?? 0) > visible && (
          <ListActionRow label={gt`Show more files`} onPress={() => setVisible(visible + 25)} />
        )}
        {(showHidden || hiddenCount > 0) && (
          <ListActionRow
            icon={showHidden ? "eye.slash" : "eye"}
            label={showHidden ? gt`Hide system files` : gt`Show system files`}
            onPress={() => setShowHidden(!showHidden)}
          />
        )}
      </SettingsSection>
      <View className="gap-3">
        <SettingsSection title={gt`Files in chats`}>
          <BotMenuRow
            label={gt`Chat`}
            value={targetValue}
            detail={targetLabel}
            options={[
              { id: "main", name: gt`Main chat` },
              { id: "new-task", name: gt`New thread` },
              ...(channels ?? []).map((channel) => ({
                id: `channel:${channel.id}`,
                name: channel.name,
              })),
              ...(tasks ?? []).map((task) => ({
                id: `task:${task.id}`,
                name: task.title || gt`Untitled thread`,
              })),
            ]}
            disabled={busy}
            onChange={selectTarget}
          />
          {target.kind === "channel" && (
            <>
              {channelFiles?.messages.flatMap((message) =>
                (message.message.attachments ?? []).map((attachment) => (
                  <FileRow
                    key={`${message.id}:${attachment.id}`}
                    name={attachment.name}
                    {...actions({
                      kind: "attachment",
                      channelId: channelFiles.channel.id,
                      ...(channelBefore === undefined ? {} : { beforeSequence: channelBefore }),
                      messageId: message.id,
                      attachmentId: attachment.id,
                    })}
                  />
                )),
              )}
              {channelFiles?.olderCursor != null && (
                <ListActionRow
                  label={gt`Older files`}
                  disabled={busy}
                  onPress={() => setChannelBefore(channelFiles.olderCursor ?? undefined)}
                />
              )}
              {channelBefore !== undefined && (
                <ListActionRow
                  label={gt`Latest files`}
                  disabled={busy}
                  onPress={() => setChannelBefore(undefined)}
                />
              )}
            </>
          )}
        </SettingsSection>
        <AppTextInput
          accessibilityLabel={gt`File name`}
          value={query}
          maxLength={255}
          onChangeText={setQuery}
          placeholder={gt`Search by file name`}
          className="min-h-12 rounded-xl bg-grouped-card p-3"
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={searchNow}
        />
        {submitted !== null && (
          <SettingsSection title={gt`Results`}>
            {!search.data?.results.length && (
              <Text accessibilityLiveRegion="polite" className="p-4 text-foreground-muted">
                {search.isPending ? gt`Searching…` : gt`No files with that name.`}
              </Text>
            )}
            {search.data?.results.slice(0, visibleSearch).map((hit) => (
              <FileRow
                key={`${hit.agentId}:${hit.messageId}:${hit.attachment.id}`}
                name={hit.attachment.name}
                detail={formatAttachmentSize(hit.attachment.size)}
                {...actions(
                  {
                    kind: "attachment",
                    attachmentId: hit.attachment.id,
                    messageId: hit.messageId,
                    ...(hit.taskId ? { taskId: hit.taskId } : {}),
                  },
                  hit.agentId,
                )}
              />
            ))}
            {(search.data?.results.length ?? 0) > visibleSearch && (
              <ListActionRow
                label={gt`Show more results`}
                onPress={() => setVisibleSearch(visibleSearch + 25)}
              />
            )}
            {search.data?.nextCursor && (
              <ListActionRow
                label={gt`Next results`}
                onPress={() => {
                  setCursors([...cursors, search.data!.nextCursor!]);
                  setVisibleSearch(25);
                }}
              />
            )}
            {cursors.length > 0 && (
              <ListActionRow
                label={gt`Previous results`}
                onPress={() => {
                  setCursors(cursors.slice(0, -1));
                  setVisibleSearch(25);
                }}
              />
            )}
          </SettingsSection>
        )}
      </View>
      <View className="gap-3">
        <SettingsSection
          title={gt`Send a file`}
          footer={
            targetClosed
              ? gt`This thread is archived. Reopen it before sending a file.`
              : gt`Goes to the chat picked above: ${{ chat: targetLabel }}.`
          }
        >
          <ListActionRow
            icon="plus"
            label={gt`Choose file`}
            disabled={busy || !canUpload}
            onPress={() => void pick()}
          />
        </SettingsSection>
        {(drafts.data?.length ?? 0) > 0 && (
          <AppTextInput
            accessibilityLabel={gt`Message to send with a file`}
            placeholder={gt`Tell the bot what to do with this file`}
            value={text}
            onChangeText={setText}
            multiline
            textAlignVertical="top"
            maxLength={100_000}
            editable={!busy}
            className="min-h-24 rounded-xl bg-grouped-card p-3"
          />
        )}
      </View>
      {drafts.data?.map((draft) => (
        <View key={draft.attachment.id} className="gap-2 rounded-xl bg-grouped-card p-4">
          <Text selectable>{draft.attachment.name}</Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {formatAttachmentSize(draft.attachment.size)}
          </Text>
          {draft.state === "sending" && (
            <Text textRole="footnote" className="text-foreground-muted">
              {draft.target?.kind === "new-task"
                ? gt`Couldn’t tell if the new thread was made. Check Threads before you send this again.`
                : gt`Couldn’t tell if this arrived. Trying again won’t send it twice.`}
            </Text>
          )}
          {draft.state === "reconciliation-required" && (
            <Text textRole="footnote" className="text-foreground-muted">
              <T>Check the chat before you send this again. It may have arrived.</T>
            </Text>
          )}
          {draft.state === "sent" && (
            <Text textRole="footnote" className="text-foreground-muted">
              {draft.target?.kind === "channel"
                ? gt`Sent to the group.`
                : draft.taskId
                  ? gt`Sent to the thread.`
                  : gt`Sent to the main chat.`}
            </Text>
          )}
          {draft.state === "sent" &&
            draft.conversationMessageId &&
            draft.committedAttachments === null && (
              <Button
                label={gt`Check again`}
                size="compact"
                disabled={busy || !canSend}
                onPress={() =>
                  void act(async () => {
                    const result = await send({
                      environmentId,
                      input: {
                        ...scope,
                        attachmentId: draft.attachment.id,
                        text: draft.sendText ?? "",
                        target: draft.target ?? { kind: "main" },
                      },
                    });
                    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                  })
                }
              />
            )}
          {draft.state === "sent" &&
            draft.conversationMessageId &&
            draft.committedAttachments?.map((file) => (
              <View key={file.id} className="gap-2">
                <Text selectable>{file.name}</Text>
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    label={gt`Preview`}
                    size="compact"
                    disabled={busy || !canRead}
                    onPress={() =>
                      void open(
                        {
                          kind: "attachment",
                          attachmentId: file.id,
                          messageId: draft.conversationMessageId!,
                          ...(draft.taskId ? { taskId: draft.taskId } : {}),
                        },
                        agentId,
                        false,
                      )
                    }
                  />
                  <Button
                    label={gt`Save or share`}
                    size="compact"
                    disabled={busy || !canRead}
                    onPress={() =>
                      void open(
                        {
                          kind: "attachment",
                          attachmentId: file.id,
                          messageId: draft.conversationMessageId!,
                          ...(draft.taskId ? { taskId: draft.taskId } : {}),
                        },
                        agentId,
                        true,
                      )
                    }
                  />
                </View>
              </View>
            ))}
          {draft.state === "sent" && !draft.conversationMessageId && (
            <Text textRole="footnote" className="text-foreground-muted">
              <T>Search for its name above to open it.</T>
            </Text>
          )}
          {draft.state === "sent" && draft.taskId && (
            <Button
              label={gt`Files in this thread`}
              size="compact"
              disabled={busy}
              onPress={() => {
                selectTarget(`task:${draft.taskId}`);
                setQuery(draft.attachment.name);
                setSubmitted(draft.attachment.name);
              }}
            />
          )}
          {(draft.state === "ready" || draft.state === "sending") && (
            <View className="flex-row flex-wrap gap-2">
              <Button
                label={
                  draft.state === "sending"
                    ? draft.target?.kind === "new-task"
                      ? gt`Check again`
                      : gt`Try again`
                    : target.kind === "new-task"
                      ? gt`Start a thread with it`
                      : gt`Send file`
                }
                size="compact"
                disabled={busy || !canSend || (draft.state === "ready" && targetClosed)}
                onPress={() =>
                  void act(async () => {
                    const result = await send({
                      environmentId,
                      input: {
                        ...scope,
                        attachmentId: draft.attachment.id,
                        text: draft.sendText ?? text,
                        target: draft.target ?? target,
                      },
                    });
                    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                  })
                }
              />
              {draft.state === "ready" && (
                <Button
                  label={gt`Remove`}
                  size="compact"
                  tone="danger"
                  disabled={busy || !canSend || (draft.state === "ready" && targetClosed)}
                  onPress={() =>
                    void act(async () => {
                      const result = await discard({
                        environmentId,
                        input: { ...scope, attachmentId: draft.attachment.id },
                      });
                      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                    })
                  }
                />
              )}
            </View>
          )}
        </View>
      ))}
      {busy && (
        <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
          <T>Moving the file…</T>
        </Text>
      )}
      {(error || workspace.error || search.error || drafts.error || taskQuery.error) && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {error ?? workspace.error ?? search.error ?? drafts.error ?? taskQuery.error}
        </Text>
      )}
      {!canRead && (
        <Text textRole="footnote" className="text-foreground-muted">
          <T>This phone can’t open bot files on this computer.</T>
        </Text>
      )}
      <FilePreviewModal
        source={preview}
        onRequestClose={() => setPreview(null)}
        onOpenError={() => {
          setError(gt`Couldn’t show this file. Try saving it instead.`);
          setPreview(null);
        }}
      />
    </View>
  );
}

function FileRow({
  name,
  detail,
  disabled,
  onOpen,
}: {
  name: string;
  detail?: string;
  disabled: boolean;
  onOpen: (save: boolean) => void;
}) {
  const gt = useGT();
  return (
    <Menu
      title={name}
      accessibilityLabel={name}
      actions={[
        { id: "preview", title: gt`Preview`, attributes: { disabled } },
        { id: "save", title: gt`Save or share`, attributes: { disabled } },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (!disabled) onOpen(nativeEvent.event === "save");
      }}
    >
      <ListRowLayout
        icon="doc"
        label={name}
        detail={detail}
        disabled={disabled}
        accessory={
          <SymbolView
            name="ellipsis"
            size={16}
            tintColorClassName="accent-chevron"
            type="monochrome"
          />
        }
      />
    </Menu>
  );
}
