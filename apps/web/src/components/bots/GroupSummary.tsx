import type { OpenbotAgent } from "@t3tools/contracts/openbot";
import type { OpenbotChannel } from "@t3tools/contracts/openbotChannels";
import { T, useGT } from "gt-react";
import { BotAvatar } from "./avatar/BotAvatar";

/** A group's name, purpose and bots, as its settings page shows them. */
export function GroupSummary({
  channel,
  agents,
}: {
  channel: OpenbotChannel;
  agents: readonly (typeof OpenbotAgent.Type)[];
}) {
  const gt = useGT();
  return (
    <>
      <div className="space-y-1 text-center">
        <h3 className="text-balance text-base font-semibold">{channel.name}</h3>
        {channel.title && <p className="text-sm text-muted-foreground">{channel.title}</p>}
        {channel.instructions && (
          <p className="whitespace-pre-wrap pt-2 text-left text-sm text-muted-foreground">
            {channel.instructions}
          </p>
        )}
      </div>
      <ul className="space-y-2">
        {channel.members.map((member) => {
          const agent = agents.find((item) => item.id === member.agentId);
          return (
            <li key={member.agentId} className="flex items-center gap-2 text-sm">
              <BotAvatar
                seed={agent?.avatarSeed ?? member.agentId}
                hue={agent?.avatarHue ?? null}
                size={24}
              />
              {agent?.name ?? gt`Unlisted bot`}
              {member.agentId === channel.leadAgentId && (
                <span className="text-xs text-muted-foreground">
                  <T>Lead</T>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
