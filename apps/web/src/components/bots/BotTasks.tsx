import { randomUUID, cn } from "../../lib/utils";
import { useAtomValue } from "@effect/atom-react";
import { useRef, useState } from "react";
import { ArrowLeftIcon, RefreshCwIcon } from "lucide-react";
import type { OpenbotWriteRequest } from "@t3tools/contracts/openbotApi";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { taskStatusLabel, taskViews } from "@t3tools/client-runtime/openbot/presentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotConversationPanel } from "../settings/BotConversationPanel";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { T, useGT, useMessages } from "gt-react";

/** One bot's tasks, each with its own conversation. */
export function BotTasks({
  environmentId,
  agentId,
  hostId,
}: {
  environmentId: EnvironmentId;
  agentId: string;
  hostId: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const pendingMessage = useRef<{ text: string; id: string } | null>(null);
  const messageIdFor = (value: string) => {
    if (pendingMessage.current?.text !== value)
      pendingMessage.current = { text: value, id: randomUUID() };
    return pendingMessage.current.id;
  };
  const [selectedTask, setSelectedTask] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const taskQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "task.list", agentId } },
    }),
  );
  const canWrite = useAtomValue(openbot.writeToHost.permissionAtom(environmentId));
  const write = useAtomCommand(openbot.writeToHost, { reportFailure: false });
  const send = async (request: OpenbotWriteRequest) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await write({ environmentId, input: { hostId, request } });
    if (result._tag === "Failure") setError(String(squashAtomCommandFailure(result)));
    else {
      pendingMessage.current = null;
      setText("");
      taskQuery.refresh();
    }
    setBusy(false);
  };
  const tasks = taskViews(taskQuery.data);
  return (
    <section className="flex min-h-0 min-w-0 flex-1" aria-label={gt`Bot tasks`}>
      <aside
        className={cn(
          "flex w-64 shrink-0 flex-col border-r bg-muted/15 @max-xl:w-full @max-xl:border-r-0",
          selectedTask && "@max-xl:hidden",
        )}
      >
        <div className="flex items-center justify-between py-2 pr-2 pl-5">
          <h2 className="text-sm font-semibold">
            <T>Tasks</T>
          </h2>
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Refresh`}
            onClick={taskQuery.refresh}
          >
            <RefreshCwIcon />
          </Button>
        </div>
        {(error || taskQuery.error) && (
          <p role="alert" className="px-5 pb-2 text-sm text-destructive @xl:hidden">
            {error ?? taskQuery.error}
          </p>
        )}
        <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2">
          {tasks?.map((task) => (
            <li key={task.id}>
              <button
                type="button"
                aria-pressed={selectedTask === task.id}
                className={cn(
                  "w-full rounded-lg p-3 text-left hover:bg-muted",
                  selectedTask === task.id && "bg-muted",
                )}
                onClick={() => setSelectedTask(task.id)}
              >
                <span className="block truncate text-sm font-medium">
                  {task.title || gt`Untitled task`}
                </span>
                <span className="text-xs text-muted-foreground">{m(taskStatusLabel(task))}</span>
              </button>
            </li>
          ))}
          {!tasks?.length && (
            <li className="p-3 text-sm text-muted-foreground">
              {taskQuery.isPending ? gt`Loading tasks…` : gt`No tasks yet`}
            </li>
          )}
        </ul>
        <form
          className="space-y-2 border-t p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim())
              void send({
                operation: "task.start",
                agentId,
                text: text.trim(),
                clientMessageId: messageIdFor(`task:${text.trim()}`),
              });
          }}
        >
          <label className="block text-xs font-medium">
            <T>New task</T>
            <Textarea
              aria-label={gt`New task`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={gt`What should this bot do?`}
              required
              maxLength={100000}
            />
          </label>
          <Button size="sm" type="submit" disabled={busy || !canWrite || !text.trim()}>
            {busy ? gt`Starting…` : gt`Start task`}
          </Button>
        </form>
      </aside>
      <div
        className={cn("flex min-h-0 min-w-0 flex-1 flex-col", !selectedTask && "@max-xl:hidden")}
      >
        {(error || taskQuery.error) && (
          <p role="alert" className="px-5 py-3 text-sm text-destructive">
            {error ?? taskQuery.error}
          </p>
        )}
        {selectedTask ? (
          <>
            <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
              <Button
                size="icon-sm"
                variant="ghost-muted"
                className="@xl:hidden"
                aria-label={gt`Back to tasks`}
                onClick={() => setSelectedTask(null)}
              >
                <ArrowLeftIcon />
              </Button>
              <h2 className="min-w-0 flex-1 truncate text-sm font-medium">
                {tasks?.find((t) => t.id === selectedTask)?.title || gt`Task`}
              </h2>
              <div className="flex gap-2">
                {tasks?.find((t) => t.id === selectedTask)?.state === "running" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !canWrite}
                    onClick={() =>
                      void send({ operation: "task.stop", agentId, taskId: selectedTask })
                    }
                  >
                    <T>Stop</T>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || !canWrite}
                  onClick={() =>
                    void send({
                      operation:
                        tasks?.find((t) => t.id === selectedTask)?.state === "closed"
                          ? "task.reopen"
                          : "task.close",
                      agentId,
                      taskId: selectedTask,
                    })
                  }
                >
                  {tasks?.find((t) => t.id === selectedTask)?.state === "closed"
                    ? gt`Reopen`
                    : gt`Close task`}
                </Button>
              </div>
            </div>
            <BotConversationPanel
              key={selectedTask}
              environmentId={environmentId}
              hostId={hostId}
              agentId={agentId}
              taskId={selectedTask}
              workspace
            />
          </>
        ) : (
          <div className="m-auto max-w-sm space-y-2 p-8 text-center">
            <h2 className="text-xl font-medium">
              <T>A space for each task</T>
            </h2>
            <p className="text-sm text-muted-foreground">
              <T>Open a task to pick up its conversation, or start a new one.</T>
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
