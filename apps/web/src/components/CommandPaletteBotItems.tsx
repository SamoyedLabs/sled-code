import * as Schema from "effect/Schema";
import { OpenbotConversationSearchPage } from "@t3tools/contracts/openbotConversation";
import { OpenbotConversationFilePage } from "@t3tools/contracts/openbotFiles";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  MessagesSquareIcon,
  SearchIcon,
  ListTodoIcon,
  Repeat2Icon,
  GitBranchIcon,
  CalendarDaysIcon,
  StoreIcon,
  BellIcon,
  PlusIcon,
} from "lucide-react";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { useDebouncedValue } from "../state/queries";
import { useEnvironmentQuery } from "../state/query";
import { openbot } from "../state/openbot";
import { channelList } from "@t3tools/client-runtime/openbot/presentation";
import { useBotRoutineIndex } from "./bots/useBotRoutineIndex";
import { SourceAgentAvatar, SourceAgentAvatarHost } from "./bots/SourceAgentAvatar";
import { markdownPlainText } from "./chat/timelineMinimapItems";
import { randomUUID } from "../lib/utils";
import {
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  ITEM_ICON_CLASS,
} from "./CommandPalette.logic";
import { validateBotWorkspaceSearch, type BotWorkspacePage } from "./bots/workspaceNavigation";
import { useGT, useMessages } from "gt-react";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";

/** A message as the start of one plain line; a row shows no more, so the rest is not parsed. */
const messageLine = (markdown: string) => markdownPlainText(markdown.slice(0, 200));

const decodeMessageMatches = Schema.decodeUnknownOption(OpenbotConversationSearchPage);
const decodeFileMatches = Schema.decodeUnknownOption(OpenbotConversationFilePage);
export function useBotCommandPaletteGroups(
  query: string,
  enabled = true,
): ReadonlyArray<
  CommandPaletteGroup & { readonly items: ReadonlyArray<CommandPaletteActionItem> }
> {
  const gt = useGT();
  const resolveMessage = useMessages();
  const primary = usePrimaryEnvironmentId();
  const search = useLocation({ select: (location) => validateBotWorkspaceSearch(location.search) });
  const { environments } = useEnvironments();
  const environmentId =
    environments.find((item) => item.environmentId === search.machine)?.environmentId ?? primary;
  const navigate = useNavigate();
  const host = useEnvironmentQuery(
    enabled && environmentId ? openbot.status({ environmentId, input: {} }) : null,
  );
  const ready = enabled && host.data?.state === "ready" && host.data.hostId;
  const agents = useEnvironmentQuery(
    environmentId && ready ? openbot.agents({ environmentId, input: {} }) : null,
  );
  const channels = useEnvironmentQuery(
    environmentId && ready
      ? openbot.readFromHost({
          environmentId,
          input: { hostId: ready, request: { operation: "channel.list" } },
        })
      : null,
  );
  const settledQuery = useDebouncedValue(query, 150);
  const searchEnabled =
    settledQuery === query &&
    query.trim().length >= 2 &&
    query.length <= 255 &&
    environmentId &&
    ready;
  const messages = useEnvironmentQuery(
    searchEnabled
      ? openbot.readFromHost({
          environmentId,
          input: { hostId: ready, request: { operation: "conversation.search", query, limit: 10 } },
        })
      : null,
  );
  const files = useEnvironmentQuery(
    searchEnabled ? openbot.fileSearch({ environmentId, input: { hostId: ready, query } }) : null,
  );
  const agentList = Array.isArray(agents.data) ? agents.data : [];
  const routines = useBotRoutineIndex({
    enabled: Boolean(searchEnabled),
    environmentId: environmentId ?? null,
    hostId: ready || null,
    agents: agentList,
    channels: channelList(channels.data) ?? [],
  });
  const messagePage = decodeMessageMatches(searchEnabled ? messages.data : undefined);
  const filePage = decodeFileMatches(searchEnabled ? files.data : undefined);
  const go = async (
    page: BotWorkspacePage,
    target?: {
      botAgent?: string;
      botChannel?: string;
      botMessage?: string;
      botTask?: string;
      botRoutine?: string;
      botCreate?: "group";
    },
  ) => {
    await navigate({
      to: "/bots",
      search: {
        ...(environmentId ? { machine: environmentId } : {}),
        botPage: page,
        ...(ready ? { botHost: ready } : {}),
        ...target,
        botVisit: randomUUID(),
      },
    });
  };
  const actions: CommandPaletteActionItem[] = (
    [
      ["search", gt`Search bot messages & files`, SearchIcon],
      ["manage", gt`New bot`, PlusIcon],
      ["tasks", gt`Bot tasks`, ListTodoIcon],
      ["flows", gt`Bot routines`, Repeat2Icon],
      ["workflows", gt`Bot workflows`, GitBranchIcon],
      ["schedule", gt`Bot schedule`, CalendarDaysIcon],
      ["marketplace", gt`Bot marketplace`, StoreIcon],
      ["attention", gt`Needs attention`, BellIcon],
    ] as const
  ).map(([page, title, Icon]) => ({
    kind: "action",
    value: `bot-action:${page}`,
    title,
    searchTerms: [title, "bots", "openbot"],
    icon: <Icon className={ITEM_ICON_CLASS} />,
    run: () => go(page),
  }));
  actions.splice(2, 0, {
    kind: "action",
    value: "bot-action:new-group",
    title: gt`New group chat`,
    searchTerms: ["new", "group", "chat", "gc", "bots"],
    icon: <MessagesSquareIcon className={ITEM_ICON_CLASS} />,
    run: () => go("chats", { botCreate: "group" }),
  });
  // The last message tells conversations apart, as it does in the Bots sidebar.
  const conversations = [
    ...agentList.map((agent) => ({
      usedAt: agent.updatedAt ?? null,
      item: {
        kind: "action" as const,
        value: `bot:${agent.id}`,
        title: agent.name,
        description: (agent.preview && messageLine(agent.preview)) || agent.title,
        descriptionIsMessage: true,
        searchTerms: [agent.name, ...(agent.title ? [agent.title] : []), "bot", "chat"],
        icon:
          environmentId && ready ? (
            <SourceAgentAvatarHost environmentId={environmentId} hostId={ready}>
              {/* Larger than its slot, so names still line up with the icon rows. */}
              <span className="flex size-4 shrink-0 items-center justify-center">
                <SourceAgentAvatar agent={agent} size={22} />
              </span>
            </SourceAgentAvatarHost>
          ) : null,
        run: () => go("chats", { botAgent: agent.id }),
      },
    })),
    ...(channelList(channels.data) ?? [])
      .filter((channel) => !channel.archived)
      .map((channel) => ({
        usedAt: channel.lastMessage?.at ?? channel.createdAt,
        item: {
          kind: "action" as const,
          value: `bot-channel:${channel.id}`,
          title: channel.name,
          description: channel.lastMessage
            ? `${channel.lastMessage.authorName}: ${messageLine(channel.lastMessage.text)}`
            : gt`Group conversation`,
          descriptionIsMessage: true,
          searchTerms: [channel.name, "group", "chat", "bots"],
          icon: <MessagesSquareIcon className={ITEM_ICON_CLASS} />,
          run: () => go("chats", { botChannel: channel.id }),
        },
      })),
  ]
    .toSorted((left, right) => (right.usedAt ?? "").localeCompare(left.usedAt ?? ""))
    .map(({ usedAt, item }): CommandPaletteActionItem => ({
      ...item,
      ...(usedAt ? { timestamp: formatRelativeTimeLabel(usedAt, resolveMessage) } : {}),
    }));
  const content: CommandPaletteActionItem[] = [
    ...(messagePage._tag === "Some"
      ? messagePage.value.results.map((hit): CommandPaletteActionItem => ({
          kind: "action",
          value: `bot-message:${hit.agentId}:${hit.message.id}`,
          title: messageLine(hit.message.text) || gt`Bot message`,
          description: gt`Bot message · ${{ value: agentList.find((agent) => agent.id === hit.agentId)?.name ?? "Conversation" }}`,
          searchTerms: [query, hit.message.text],
          icon: <MessagesSquareIcon className={ITEM_ICON_CLASS} />,
          run: () =>
            go("chats", {
              botAgent: hit.agentId,
              botMessage: hit.message.id,
              ...(hit.taskId ? { botTask: hit.taskId } : {}),
            }),
        }))
      : []),
    ...(filePage._tag === "Some"
      ? filePage.value.results.slice(0, 10).map((hit): CommandPaletteActionItem => ({
          kind: "action",
          value: `bot-file:${hit.agentId}:${hit.messageId}:${hit.attachment.id}`,
          title: hit.attachment.name,
          description: gt`Bot attachment · Open source message`,
          searchTerms: [query, hit.attachment.name],
          icon: <SearchIcon className={ITEM_ICON_CLASS} />,
          run: () =>
            go("chats", {
              botAgent: hit.agentId,
              botMessage: hit.messageId,
              ...(hit.taskId ? { botTask: hit.taskId } : {}),
            }),
        }))
      : []),
    ...(searchEnabled && (messages.error || files.error || routines.failed)
      ? [
          {
            kind: "action" as const,
            value: "bot-search-error",
            title: gt`Some bot search results could not load`,
            description: gt`Check the selected host connection and search permissions.`,
            searchTerms: [query],
            icon: <SearchIcon className={ITEM_ICON_CLASS} />,
            disabled: true,
            run: async () => {},
          },
        ]
      : []),
  ];
  return [
    ...(conversations.length
      ? [{ value: "bot-conversations", label: gt`Bot conversations`, items: conversations }]
      : []),
    { value: "bot-actions", label: gt`Bots`, items: actions },
    ...(routines.items.length
      ? [
          {
            value: "bot-routines",
            label: gt`Bot routines`,
            items: routines.items.map((routine) => ({
              kind: "action" as const,
              value: `bot-routine:${routine.agentId ?? routine.channelId}:${routine.id}`,
              title: routine.name,
              description: gt`Routine · ${{ detail: routine.detail }}`,
              searchTerms: [routine.name, routine.detail, "routine", "schedule"],
              icon: <Repeat2Icon className={ITEM_ICON_CLASS} />,
              run: () =>
                go(
                  "chats",
                  routine.agentId
                    ? { botAgent: routine.agentId, botRoutine: routine.id }
                    : routine.channelId
                      ? { botChannel: routine.channelId }
                      : {},
                ),
            })),
          },
        ]
      : []),
    ...(content.length
      ? [{ value: "bot-content", label: gt`Bot messages & files`, items: content }]
      : []),
  ];
}
