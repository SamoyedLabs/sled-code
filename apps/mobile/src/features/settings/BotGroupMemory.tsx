import { useAtomValue } from "@effect/atom-react";
import type { OpenbotChannelAdminRequest } from "@t3tools/contracts/openbotChannels";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { channelExtras } from "@t3tools/client-runtime/openbot/presentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotMemoryList } from "./BotMemoryList";
import { useGT } from "gt-react-native";

/** Memory every bot in one group shares. */
export function BotGroupMemory({
  environmentId,
  hostId,
  channelId,
}: {
  environmentId: EnvironmentId;
  hostId: string;
  channelId: string;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const query = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "channel.memories", channelId } },
    }),
  );
  const canManage = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId,
      request: { operation: "channel.memory.clear", channelId },
    }),
  );
  const command = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const act = async (request: OpenbotChannelAdminRequest) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    const result = await command({ environmentId, input: { hostId, request } });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(String(squashAtomCommandFailure(result)));
      return false;
    }
    query.refresh();
    return true;
  };
  return (
    <BotMemoryList
      memories={channelExtras(query.data, "memories")}
      loadError={query.error}
      error={error}
      empty={gt`Nothing saved yet. Add something every bot in this group should remember.`}
      disabled={busy || !canManage}
      onRetry={query.refresh}
      onAdd={(text) => act({ operation: "channel.memory.create", channelId, text })}
      onSave={(memoryId, text) =>
        act({ operation: "channel.memory.update", channelId, memoryId, text })
      }
      onDelete={(memoryId) => act({ operation: "channel.memory.delete", channelId, memoryId })}
    />
  );
}
