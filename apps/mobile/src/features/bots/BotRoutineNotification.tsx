import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { notificationRoutineRuns } from "@t3tools/client-runtime/openbot/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { openbot } from "../../state/openbot";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Muted, Problem } from "../settings/BotFormParts";
import { SettingsSection } from "../settings/components/SettingsSection";
import { runStatusText } from "@t3tools/client-runtime/openbot/presentation";
import { runTimeText } from "./routineRunText";
import { T, useGT } from "gt-react-native";
export function BotRoutineNotification({
  environmentId,
  hostId,
  agentId,
  routineId,
  runId,
}: {
  environmentId: EnvironmentId;
  hostId: string;
  agentId: string;
  routineId: string;
  runId?: string;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "routine.runs", agentId, routineId } },
    }),
  );
  const runs = notificationRoutineRuns(query.data, routineId, runId);
  return (
    <>
      {query.isPending && runs === null && (
        <Muted>
          <T>Loading…</T>
        </Muted>
      )}
      <Problem>{query.error}</Problem>
      {runs && runs.length > 0 && (
        <SettingsSection title={gt`Result`}>
          {runs.map((run) => (
            <ListRowLayout
              key={run.id}
              label={run.routineName}
              description={
                run.error
                  ? `${runTimeText(run.updatedAt)}\n${run.error}`
                  : runTimeText(run.updatedAt)
              }
              detail={runStatusText(run.status)}
            />
          ))}
        </SettingsSection>
      )}
      {runs?.length === 0 && (
        <Muted>
          <T>The computer no longer keeps this run.</T>
        </Muted>
      )}
    </>
  );
}
