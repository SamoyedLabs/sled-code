import { useAtomValue } from "@effect/atom-react";
import type {
  OpenbotAgentFileSource,
  OpenbotMaterializedFile,
} from "@t3tools/contracts/openbotFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import {
  AttachmentTransferError,
  deletePendingAttachmentUpload,
  formatAttachmentSize,
  runAttachmentUploadCycle,
} from "@t3tools/client-runtime/state/attachments";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { channelPage } from "@t3tools/client-runtime/openbot/presentation";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import { DownloadIcon, FileIcon, UploadIcon } from "lucide-react";
import { useRef, useState } from "react";
import { T, useGT } from "gt-react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { assetEnvironment } from "../../state/assets";
import { attachmentEnvironment } from "../../state/attachments";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { readPreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { downloadMedia } from "../media/mediaContent";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Textarea } from "../ui/textarea";
import { SettingsCard } from "./upstream/settings/SettingsParts";

/** Files sent in one group, and a way to send another. */
export function GroupFiles({
  environmentId,
  hostId,
  channelId,
  agentId,
}: {
  environmentId: EnvironmentId;
  hostId: string;
  channelId: string;
  /** The member whose computer access stores and reads the files. */
  agentId: string;
}) {
  const gt = useGT();
  const [before, setBefore] = useState<number | undefined>(undefined);
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<OpenbotMaterializedFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const query = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: {
        hostId,
        request: {
          operation: "channel.read",
          channelId,
          ...(before === undefined ? {} : { beforeSequence: before }),
        },
      },
    }),
  );
  const drafts = useEnvironmentQuery(
    openbot.fileDrafts({ environmentId, input: { hostId, agentId } }),
  );
  const page = channelPage(query.data);
  const files =
    page?.messages.flatMap((message) =>
      (message.message.attachments ?? []).map((attachment) => ({
        attachment,
        source: {
          kind: "attachment" as const,
          channelId,
          ...(before === undefined ? {} : { beforeSequence: before }),
          messageId: message.id,
          attachmentId: attachment.id,
        },
      })),
    ) ?? [];
  const waiting =
    drafts.data?.filter(
      (draft) =>
        draft.state !== "sent" &&
        (draft.target?.kind === "channel"
          ? draft.target.channelId === channelId
          : draft.target == null),
    ) ?? [];
  const canRead = useAtomValue(openbot.fileMaterialize.permissionAtom(environmentId));
  const canUpload = useAtomValue(openbot.fileUploadDraft.permissionAtom(environmentId));
  const canSend = useAtomValue(openbot.fileSendDraft.permissionAtom(environmentId));
  const materialize = useAtomCommand(openbot.fileMaterialize, { reportFailure: false });
  const upload = useAtomCommand(openbot.fileUploadDraft, { reportFailure: false });
  const send = useAtomCommand(openbot.fileSendDraft, { reportFailure: false });
  const discard = useAtomCommand(openbot.fileDiscardDraft, { reportFailure: false });
  const asset = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const act = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const result = await settlePromise(action);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setError(cause instanceof Error ? cause.message : gt`That didn’t work. Try again.`);
    }
    lock.current = false;
    setBusy(false);
    drafts.refresh();
    query.refresh();
  };
  const open = (source: OpenbotAgentFileSource, save: boolean) =>
    act(async () => {
      const result = await materialize({
        environmentId,
        input: { hostId, agentId, source },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      if (!save) {
        setPreview(result.value);
        return;
      }
      const minted = await asset({
        environmentId,
        input: {
          resource: {
            _tag: "attachment",
            attachmentId: result.value.attachmentId,
            fileName: result.value.name,
            mimeType: result.value.mimeType,
            disposition: "attachment",
          },
        },
      });
      if (minted._tag === "Failure") throw squashAtomCommandFailure(minted);
      const connection = readPreparedConnection(environmentId);
      const url = connection && resolveAssetUrl(connection.httpBaseUrl, minted.value.relativeUrl);
      if (!url) throw new Error("Reconnect to this environment and try again.");
      await downloadMedia(url, result.value.name);
    });
  const pick = (file: File) =>
    act(async () => {
      if (file.size <= 0 || file.size > PROVIDER_SEND_TURN_MAX_FILE_BYTES)
        throw new Error(
          gt`Choose a file with something in it, up to ${{ size: formatAttachmentSize(PROVIDER_SEND_TURN_MAX_FILE_BYTES) }}.`,
        );
      const mimeType = file.type || "application/octet-stream";
      const pending = await Effect.runPromise(
        runAttachmentUploadCycle({
          registry: appAtomRegistry,
          createUploadUrl: attachmentEnvironment.createUploadUrl,
          remove: attachmentEnvironment.remove,
          environmentId,
          upload: { type: "file", name: file.name, sizeBytes: file.size, mimeType },
          resolveUploadUrl: (relativeUrl) => {
            const connection = readPreparedConnection(environmentId);
            return connection ? resolveAssetUrl(connection.httpBaseUrl, relativeUrl) : null;
          },
          transport: (url) =>
            Effect.tryPromise({
              try: (signal) =>
                // oxlint-disable-next-line effecttsgo/global-fetch-in-effect -- The browser sends the file directly to its signed upload URL.
                fetch(url, {
                  method: "POST",
                  body: file,
                  headers: { "Content-Type": mimeType },
                  signal,
                }).then((response) => {
                  if (!response.ok)
                    throw new AttachmentTransferError({
                      cause: "Could not upload this file to the environment.",
                    });
                }),
              catch: (cause) => new AttachmentTransferError({ cause }),
            }),
        }),
      );
      const delivered = await settlePromise(async () => {
        if (pending.status === "failed") throw pending.error;
        const result = await upload({
          environmentId,
          input: {
            hostId,
            agentId,
            attachmentId: pending.attachmentId,
            name: file.name,
            mimeType,
            size: file.size,
          },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      });
      if (pending.attachmentId)
        deletePendingAttachmentUpload({
          registry: appAtomRegistry,
          remove: attachmentEnvironment.remove,
          environmentId,
          attachmentId: pending.attachmentId,
        });
      if (delivered._tag === "Failure") throw squashAtomCommandFailure(delivered);
    });
  const chooseFile = (
    <Button
      size="sm"
      variant={waiting.length > 0 ? "outline" : "default"}
      disabled={busy || !canUpload}
      onClick={() => picker.current?.click()}
    >
      <UploadIcon aria-hidden className="size-4" />
      <T>Send a file</T>
    </Button>
  );
  const empty = !query.isPending && !query.error && files.length === 0 && waiting.length === 0;
  return (
    <div className="space-y-4" aria-busy={busy}>
      <input
        ref={picker}
        type="file"
        className="hidden"
        aria-label={gt`Send a file`}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void pick(file);
        }}
      />
      {waiting.map((draft) => (
        <SettingsCard key={draft.attachment.id}>
          <div className="space-y-3 p-4">
            <FileName name={draft.attachment.name} size={draft.attachment.size} />
            {draft.state === "ready" ? (
              <Textarea
                aria-label={gt`Message to send with the file`}
                placeholder={gt`Add a message (optional)`}
                maxLength={100_000}
                value={text}
                disabled={busy}
                onChange={(event) => setText(event.target.value)}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                {draft.state === "sending"
                  ? gt`This may not have arrived. Sending again won’t post it twice.`
                  : gt`Check the group chat before you send this again.`}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {(draft.state === "ready" || draft.state === "sending") && (
                <Button
                  size="sm"
                  disabled={busy || !canSend}
                  onClick={() =>
                    void act(async () => {
                      const result = await send({
                        environmentId,
                        input: {
                          hostId,
                          agentId,
                          attachmentId: draft.attachment.id,
                          text: draft.sendText ?? text,
                          target: draft.target ?? { kind: "channel", channelId },
                        },
                      });
                      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                      setText("");
                    })
                  }
                >
                  {draft.state === "sending" ? gt`Send again` : gt`Send`}
                </Button>
              )}
              {draft.state === "ready" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !canSend}
                  onClick={() =>
                    void act(async () => {
                      const result = await discard({
                        environmentId,
                        input: { hostId, agentId, attachmentId: draft.attachment.id },
                      });
                      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                    })
                  }
                >
                  <T>Remove</T>
                </Button>
              )}
            </div>
          </div>
        </SettingsCard>
      ))}
      {(error || query.error || drafts.error) && (
        <p role="alert" className="text-sm text-destructive">
          {error ?? query.error ?? drafts.error}
        </p>
      )}
      {query.isPending && !page && (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading files…</T>
        </p>
      )}
      {empty && before === undefined ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileIcon aria-hidden />
            </EmptyMedia>
            <EmptyTitle>
              <T>No files here</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Files that you or the bots send in this group show here.</T>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{chooseFile}</EmptyContent>
        </Empty>
      ) : (
        page && <div className="flex justify-end">{chooseFile}</div>
      )}
      {empty && before !== undefined && (
        <p className="text-sm text-muted-foreground">
          <T>No files in these older messages.</T>
        </p>
      )}
      {files.length > 0 && (
        <SettingsCard>
          {files.map(({ attachment, source }) => (
            <div
              key={`${source.messageId}:${attachment.id}`}
              className="flex items-center gap-1 pe-2"
            >
              <button
                type="button"
                className="min-w-0 flex-1 px-4 py-3 text-left hover:bg-muted/50 disabled:opacity-60"
                disabled={busy || !canRead}
                onClick={() => void open(source, false)}
              >
                <FileName name={attachment.name} size={attachment.size} />
              </button>
              <Button
                variant="ghost-muted"
                size="icon-sm"
                disabled={busy || !canRead}
                aria-label={gt`Download ${{ name: attachment.name }}`}
                onClick={() => void open(source, true)}
              >
                <DownloadIcon aria-hidden className="size-4" />
              </Button>
            </div>
          ))}
        </SettingsCard>
      )}
      {(page?.olderCursor != null || before !== undefined) && (
        <div className="flex gap-2">
          {page?.olderCursor != null && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setBefore(page.olderCursor ?? undefined)}
            >
              <T>Older</T>
            </Button>
          )}
          {before !== undefined && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setBefore(undefined)}
            >
              <T>Newest</T>
            </Button>
          )}
        </div>
      )}
      {preview && (
        <AttachmentFilePreview
          name={preview.name}
          mimeType={preview.mimeType}
          sizeBytes={preview.size}
          asset={{ environmentId, attachmentId: preview.attachmentId }}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}

function FileName({ name, size }: { name: string; size: number }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{name}</span>
        <span className="block text-xs tabular-nums text-muted-foreground">
          {formatAttachmentSize(size)}
        </span>
      </span>
    </span>
  );
}
