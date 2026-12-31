import { createFileRoute, redirect } from "@tanstack/react-router";
import { OpenbotNotificationTarget } from "@t3tools/contracts/openbot-continuity";
import { parseBotNotificationDeepLink } from "@t3tools/shared/agentAwareness";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodeTarget = Schema.decodeUnknownOption(OpenbotNotificationTarget);

/** Opens a notification's chat, group or routine in the workspace. */
export const Route = createFileRoute("/_chat/bots/$")({
  beforeLoad: ({ location: { pathname } }) => {
    if (pathname === "/bots/ai-elements-preview") return;
    const target = Option.getOrNull(decodeTarget(parseBotNotificationDeepLink(pathname)));
    throw redirect({
      to: "/bots",
      replace: true,
      search: target
        ? {
            machine: target.environmentId,
            botHost: target.hostId,
            ...(target.channelId
              ? { botChannel: target.channelId }
              : {
                  botAgent: target.agentId,
                  botTask: target.taskId,
                  botRoutine: target.routineId,
                }),
            botVisit: pathname,
          }
        : {},
    });
  },
  component: () => null,
});
