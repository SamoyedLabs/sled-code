import type { CommandPaletteItem } from "@t3tools/client-runtime/command-palette";
import { channelList, chatPreview } from "@t3tools/client-runtime/openbot/presentation";
import { useGT } from "gt-react-native";

import { useEnvironments } from "../../state/environments";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { resolveRosterEnvironment } from "../bots/bot-roster-state";

/**
 * Bots and group chats, most recently used first, with the commands the Bots tab lists.
 * The caller navigates: `apps/mobile-nitro`'s palette is outside every navigator.
 */
export function useBotPaletteItems(navigation: {
  navigate(name: string, params?: object): void;
}): ReadonlyArray<CommandPaletteItem> {
  const gt = useGT();
  const { environments } = useEnvironments();
  const environment = resolveRosterEnvironment(environments, null);
  const environmentId =
    environment?.connection.phase === "connected" ? environment.environmentId : null;
  const host = useEnvironmentQuery(
    environmentId === null ? null : openbot.status({ environmentId, input: {} }),
  );
  const hostId = host.data?.state === "ready" ? host.data.hostId : null;
  const ready = environmentId !== null && hostId ? { environmentId, hostId } : null;
  const agents = useEnvironmentQuery(
    ready ? openbot.agents({ environmentId: ready.environmentId, input: {} }) : null,
  );
  const groups = useEnvironmentQuery(
    ready
      ? openbot.readFromHost({
          environmentId: ready.environmentId,
          input: { hostId: ready.hostId, request: { operation: "channel.list" } },
        })
      : null,
  );
  const conversations: { readonly usedAt: number; readonly item: CommandPaletteItem }[] = ready
    ? [
        ...(agents.data ?? []).map((agent) => ({
          usedAt: Date.parse(agent.updatedAt ?? "") || 0,
          item: {
            key: `bot:${agent.id}`,
            kind: "bot" as const,
            title: agent.name,
            detail: chatPreview(agent.preview) || agent.title || "",
            searchTerms: [...(agent.title ? [agent.title] : []), "bot", "chat"],
            run: () =>
              navigation.navigate("Bots", {
                selection: {
                  ...ready,
                  agentId: agent.id,
                  name: agent.name,
                  ...(agent.avatarSeed ? { avatarSeed: agent.avatarSeed } : {}),
                  avatarHue: agent.avatarHue ?? null,
                },
              }),
          },
        })),
        ...(channelList(groups.data) ?? [])
          .filter((group) => !group.archived)
          .map((group) => ({
            usedAt: Date.parse(group.lastMessage?.at ?? group.createdAt) || 0,
            item: {
              key: `bot-group:${group.id}`,
              kind: "bot" as const,
              title: group.name,
              detail: group.lastMessage
                ? `${group.lastMessage.authorName}: ${chatPreview(group.lastMessage.text)}`
                : gt`Group chat`,
              searchTerms: ["group", "chat", "bots"],
              run: () =>
                navigation.navigate("BotGroupChat", {
                  ...ready,
                  channelId: group.id,
                  name: group.name,
                }),
            },
          })),
      ].sort((left, right) => right.usedAt - left.usedAt)
    : [];
  return [
    ...conversations.map(({ item }) => item),
    ...(ready
      ? [
          {
            key: "newBot",
            kind: "action" as const,
            group: "bots" as const,
            title: gt`New bot`,
            searchTerms: ["add agent", "create", "openbot"],
            run: () => navigation.navigate("SettingsBotNew", ready),
          },
          {
            key: "newBotGroup",
            kind: "action" as const,
            group: "bots" as const,
            title: gt`New group chat`,
            searchTerms: ["group", "gc", "bots"],
            run: () => navigation.navigate("BotGroups", { ...ready, create: true }),
          },
        ]
      : []),
    {
      key: "bots",
      kind: "action",
      group: "bots",
      title: gt`All bots`,
      searchTerms: ["bots", "openbot", "persistent", "teammates"],
      run: () => navigation.navigate("Bots", { openRoster: true }),
    },
  ];
}
