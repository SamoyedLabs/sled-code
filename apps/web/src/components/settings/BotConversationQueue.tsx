import { runStatusText } from "@t3tools/client-runtime/openbot/presentation";
import { BotQueueAttachmentsEnvironment } from "./BotQueueAttachmentsEnvironment";
import { useEffect, useRef, useState } from "react";
import {
  BotQueueEditSession,
  type BotQueueEdit,
} from "@t3tools/client-runtime/openbot/presentation";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import type { useBotConversationPanel } from "./useBotConversationPanel";
import { T, Var, useGT } from "gt-react";
export function BotConversationQueue({
  controller: c,
  agentId,
}: {
  controller: ReturnType<typeof useBotConversationPanel>;
  agentId: string;
}) {
  const gt = useGT();
  const [attachmentsActive, setAttachmentsActive] = useState(false);
  const [edit, setEdit] = useState<BotQueueEdit | null>(null);
  const session = useRef(new BotQueueEditSession());
  const releaseOnLeave = useRef<(() => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release the external host edit lease when its panel unmounts.
  useEffect(() => () => releaseOnLeave.current?.(), []);
  const begin = async (deliveryId: string) => {
    const pending = session.current.begin(deliveryId, randomUUID);
    if (!pending) return;
    setEdit(pending);
    releaseOnLeave.current = () => {
      void c.releaseEdit(pending.deliveryId, pending.editId);
    };
    const acquired = await c.beginEdit(pending.deliveryId, pending.editId);
    if (acquired) setEdit(session.current.confirm(pending.editId, acquired));
  };
  if (c.taskId)
    return (
      <BotQueueAttachmentsEnvironment
        controller={c}
        legacyEditing={false}
        onActiveChange={setAttachmentsActive}
      />
    );
  const disabled = c.busy || !c.permission || attachmentsActive;
  const queued =
    c.queue?.deliveries
      .filter((d) => d.status === "queued")
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)) ?? [];
  return (
    <section aria-label={gt`Bot queue`} className="space-y-3">
      <h3>
        <T>Queue</T>
      </h3>
      <BotQueueAttachmentsEnvironment
        controller={c}
        legacyEditing={edit !== null}
        onActiveChange={setAttachmentsActive}
      />
      {c.queue?.hold && (
        <p>
          <T>Queue held by channel work.</T>
        </p>
      )}
      {(c.queue?.deliveries ?? [])
        .filter((d) => d.status !== "completed" && d.status !== "cancelled")
        .slice(0, 100)
        .map((d) => (
          <div key={d.id} className="space-y-2">
            <p>
              {runStatusText(d.status)} · {d.text}
            </p>
            {d.error && <p>{d.error}</p>}
            {d.status === "queued" && (
              <div className="flex flex-wrap gap-2">
                <Button disabled={disabled || edit !== null} onClick={() => void begin(d.id)}>
                  <T>Edit</T>
                </Button>
                <Button
                  disabled={disabled}
                  onClick={() =>
                    void c.act({ operation: "queue.cancel", agentId, deliveryId: d.id })
                  }
                >
                  <T>Cancel delivery</T>
                </Button>
                <Button
                  disabled={disabled || !c.snapshot?.activeTurnId}
                  onClick={() => {
                    if (c.snapshot?.activeTurnId)
                      void c.act({
                        operation: "queue.steer",
                        agentId,
                        deliveryId: d.id,
                        expectedTurnId: c.snapshot.activeTurnId,
                      });
                  }}
                >
                  <T>Steer running turn</T>
                </Button>
                <Button
                  disabled={disabled || queued.length > 100 || queued[0]?.id === d.id}
                  onClick={() =>
                    void c.act({
                      operation: "queue.reorder",
                      agentId,
                      deliveryIds: [d.id, ...queued.filter((q) => q.id !== d.id).map((q) => q.id)],
                    })
                  }
                >
                  <T>Move first</T>
                </Button>
              </div>
            )}
            {d.status === "failed" && d.turnId && (
              <Button
                disabled={disabled}
                onClick={() =>
                  void c.act({ operation: "queue.acknowledgeFailure", agentId, turnId: d.turnId! })
                }
              >
                <T>Acknowledge failure</T>
              </Button>
            )}
          </div>
        ))}
      {edit && (
        <div className="space-y-2">
          {edit.state === "pending" ? (
            <>
              <p role="status">
                <T>
                  This edit has not been confirmed. Retry or release it before editing another
                  message.
                </T>
              </p>
              <Button disabled={disabled} onClick={() => void begin(edit.deliveryId)}>
                <T>Retry edit</T>
              </Button>
            </>
          ) : (
            <>
              {edit.keepAttachmentIds.map((id) => (
                <Button
                  key={id}
                  disabled={disabled}
                  onClick={() =>
                    setEdit(
                      session.current.retainAttachments(
                        edit.editId,
                        edit.keepAttachmentIds.filter((keep) => keep !== id),
                      ),
                    )
                  }
                >
                  <T>
                    Remove retained file <Var>{id}</Var>
                  </T>
                </Button>
              ))}
              <Textarea
                aria-label={gt`Edit queued message`}
                value={edit.text}
                maxLength={100000}
                disabled={disabled}
                onChange={(e) => setEdit(session.current.changeText(e.target.value))}
              />
              <Button
                disabled={disabled}
                onClick={async () => {
                  if (
                    await c.act({
                      operation: "queue.edit",
                      agentId,
                      deliveryId: edit.deliveryId,
                      editId: edit.editId,
                      text: edit.text,
                      keepAttachmentIds: edit.keepAttachmentIds,
                      action: "save",
                      attachmentDraftIds: [],
                    })
                  ) {
                    setEdit(session.current.finish(edit.editId));
                    releaseOnLeave.current = null;
                  }
                }}
              >
                <T>Save queue edit</T>
              </Button>
            </>
          )}
          <Button
            disabled={disabled}
            onClick={async () => {
              if (
                await c.act({
                  operation: "queue.edit",
                  agentId,
                  deliveryId: edit.deliveryId,
                  editId: edit.editId,
                  action: "cancel",
                })
              ) {
                setEdit(session.current.finish(edit.editId));
                releaseOnLeave.current = null;
              }
            }}
          >
            <T>Release edit</T>
          </Button>
          <p>
            <T>
              Release this edit before leaving; a connection failure can prevent automatic release.
            </T>
          </p>
        </div>
      )}
    </section>
  );
}
