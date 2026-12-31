import { Link } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { runStatusText } from "@t3tools/client-runtime/openbot/presentation";
import { ChevronRightIcon } from "lucide-react";
import { useGT } from "gt-react";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { SettingsCard, SettingsSection } from "../bots/upstream/settings/SettingsParts";

/** The Sled threads one bot has started, newest result first as its computer sends them. */
export function BotCodingWork({
  environmentId,
  hostId,
  agentId,
}: {
  environmentId: EnvironmentId;
  hostId: string;
  agentId: string;
}) {
  const gt = useGT();
  const work = useEnvironmentQuery(
    openbot.codingTasks({ environmentId, input: { hostId, agentId } }),
  );
  if (work.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {work.error}
      </p>
    );
  if (!work.data?.length) return null;
  return (
    <SettingsSection title={gt`Work it started`}>
      <SettingsCard>
        {work.data.map((task) => (
          <Link
            key={`${task.origin.taskId}:${task.operationId}`}
            to="/$environmentId/$threadId"
            params={{ environmentId, threadId: task.threadId }}
            className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50"
          >
            <span className="min-w-0 flex-1 space-y-1">
              <span className="block text-sm font-medium">
                {task.pendingRequestIds.length > 0 ? gt`Needs you` : runStatusText(task.state)}
              </span>
              {task.result && (
                <span className="line-clamp-2 block text-xs text-muted-foreground">
                  {task.result}
                </span>
              )}
            </span>
            <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
