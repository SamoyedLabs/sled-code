import {
  botNotificationDeepLink,
  type BotNotificationTarget,
  parseBotNotificationDeepLink,
} from "@t3tools/shared/agentAwareness";

import { type AppLink, parseAppLink } from "./appLinks.ts";

function botLink(target: BotNotificationTarget): AppLink | null {
  const deepLink = botNotificationDeepLink(target);
  return deepLink === null ? null : parseAppLink(deepLink);
}

function botTargetFromFields(
  fields: Readonly<Record<string, unknown>>,
): BotNotificationTarget | null {
  const { kind, environmentId, hostId, agentId } = fields;
  if (
    kind !== "bot" ||
    typeof environmentId !== "string" ||
    typeof hostId !== "string" ||
    typeof agentId !== "string"
  ) {
    return null;
  }
  const { taskId, channelId, routineId, routineRunId } = fields;
  return {
    kind,
    environmentId,
    hostId,
    agentId,
    ...(typeof taskId === "string" ? { taskId } : {}),
    ...(typeof channelId === "string" ? { channelId } : {}),
    ...(typeof routineId === "string" ? { routineId } : {}),
    ...(typeof routineRunId === "string" ? { routineRunId } : {}),
  };
}

/**
 * The thread or bot a tapped notification opens, from the relay's `{ environmentId, threadId,
 * deepLink }` body (apps/mobile's extractAgentNotificationDeepLink). No other link is followed.
 */
export function notificationLinkFromBody(body: string): AppLink | null {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { deepLink, environmentId, threadId } = data as Readonly<Record<string, unknown>>;
  if (typeof deepLink === "string" && !/[?#]/.test(deepLink)) {
    const target = parseBotNotificationDeepLink(deepLink);
    const link = target === null ? parseAppLink(deepLink) : botLink(target);
    if (link?.kind === "thread" || (target !== null && link !== null)) return link;
  }
  const target = botTargetFromFields(data as Readonly<Record<string, unknown>>);
  if (target !== null) return botLink(target);
  if (
    typeof environmentId === "string" &&
    environmentId.length > 0 &&
    typeof threadId === "string" &&
    threadId.length > 0
  ) {
    return { kind: "thread", environmentId, threadId };
  }
  return null;
}
