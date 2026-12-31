import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { Muted, Problem } from "../settings/BotFormParts";
import { BotSheetRow } from "../settings/BotSheetRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { BotRoutineList, BotRoutineSheet } from "./BotRoutineEditor";
import { BotRoutineFlows } from "./BotRoutineFlows";
import { useBotRoutineDiscovery } from "./useBotRoutines";
import { T, useGT } from "gt-react-native";

type Host = { environmentId: EnvironmentId; hostId: string };

/** Routine actions that cover every bot and group on one computer. */
export function BotRoutineTools({ onChanged, ...host }: Host & { onChanged?: () => void }) {
  const gt = useGT();
  const [creating, setCreating] = useState(false);
  return (
    <SettingsSection>
      <ListActionRow icon="plus" label={gt`New routine`} onPress={() => setCreating(true)} />
      <BotSheetRow icon="list.bullet.indent" label={gt`All routines`}>
        <AllRoutines {...host} />
      </BotSheetRow>
      <BotSheetRow icon="arrow.triangle.branch" label={gt`Pass answers between bots`}>
        <BotRoutineFlows {...host} />
      </BotSheetRow>
      {creating && (
        <BotRoutineSheet
          {...host}
          owner={null}
          routineId={null}
          title={gt`New routine`}
          onClose={() => {
            setCreating(false);
            onChanged?.();
          }}
        />
      )}
    </SettingsSection>
  );
}

function AllRoutines(host: Host) {
  const { agents, channels, error } = useBotRoutineDiscovery(host.environmentId, host.hostId);
  return (
    <>
      <Problem>{error}</Problem>
      {agents.length === 0 && channels.length === 0 && !error && (
        <Muted>
          <T>Create a bot first, then give it a routine.</T>
        </Muted>
      )}
      {agents.map((agent) => (
        <BotRoutineList
          key={agent.id}
          {...host}
          owner={{ kind: "agent", id: agent.id }}
          title={agent.name}
        />
      ))}
      {channels.map((group) => (
        <BotRoutineList
          key={group.id}
          {...host}
          owner={{ kind: "channel", id: group.id }}
          title={group.title || group.name}
        />
      ))}
      {agents.length + channels.length > 0 && (
        <Muted>
          <T>Only bots and groups with a routine show here.</T>
        </Muted>
      )}
    </>
  );
}
