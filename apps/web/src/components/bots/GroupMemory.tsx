import type { OpenbotChannelAdminRequest } from "@t3tools/contracts/openbotChannels";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { channelExtras } from "@t3tools/client-runtime/openbot/presentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { useState } from "react";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { confirmed } from "../settings/BotConnectionControls";
import { AgentMemoriesView } from "./upstream/memory/AgentMemoriesView";

const MEMORY_LIMIT = 500;

/** What every bot in one group remembers. */
export function GroupMemory({
  environmentId,
  hostId,
  channelId,
  name,
  onBack,
  onClose,
}: {
  environmentId: EnvironmentId;
  hostId: string;
  channelId: string;
  name: string;
  onBack: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "channel.memories", channelId } },
    }),
  );
  const canEdit = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId,
      request: { operation: "channel.memory.clear", channelId },
    }),
  );
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (id: string, request: OpenbotChannelAdminRequest) => {
    if (savingId !== null) return false;
    setSavingId(id);
    setError(null);
    const result = await admin({ environmentId, input: { hostId, request } });
    setSavingId(null);
    if (result._tag === "Failure") {
      setError(String(squashAtomCommandFailure(result)));
      return false;
    }
    query.refresh();
    return true;
  };
  const withinLimit = (text: string) => {
    if (text.length <= MEMORY_LIMIT) return true;
    setError(gt`Keep a memory under ${{ limit: String(MEMORY_LIMIT) }} characters.`);
    return false;
  };
  return (
    <AgentMemoriesView
      ownerNoun="channel"
      ownerLabel={name}
      memories={
        channelExtras(query.data, "memories")?.filter((row) => row.channelId === channelId) ?? []
      }
      loading={query.isPending && query.data === null}
      error={error ?? query.error}
      reachedLimit={null}
      savingId={savingId}
      canEdit={canEdit}
      onBack={onBack}
      onClose={onClose}
      onCreate={async (text) =>
        withinLimit(text) &&
        (await run("new", { operation: "channel.memory.create", channelId, text }))
      }
      onUpdate={async (memory, text) =>
        withinLimit(text) &&
        (await run(memory.id, {
          operation: "channel.memory.update",
          channelId,
          memoryId: memory.id,
          text,
        }))
      }
      onDelete={(memory) =>
        void confirmed(gt`Delete this memory? Every bot in the group forgets it.`).then((yes) => {
          if (yes)
            void run(memory.id, {
              operation: "channel.memory.delete",
              channelId,
              memoryId: memory.id,
            });
        })
      }
      onSetEveryChat={() => undefined}
      onLetAgentDecide={() => undefined}
      onClearAll={() =>
        void confirmed(gt`Delete every memory in this group? You can’t undo this.`).then((yes) => {
          if (yes) void run("clear", { operation: "channel.memory.clear", channelId });
        })
      }
    />
  );
}
