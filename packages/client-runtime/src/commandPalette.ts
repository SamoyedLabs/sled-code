import {
  foldSearchQuery,
  isMessagePhraseMatch,
  PALETTE_SECONDARY_LIMIT,
  PALETTE_THREAD_LIMIT,
  rankSearchGroups,
  scoreSearchTerms,
  scoreThreadSearch,
  type SearchMatchHint,
  type SearchRange,
  type SearchTermsMatch,
  type ThreadSearchSubject,
} from "@t3tools/shared/paletteSearch";
import { type M, msg, mSource } from "gt-i18n";

import type { EnvironmentProject } from "./state/models.ts";

const HOME_PROJECT_LIMIT = 2;
const HOME_THREAD_LIMIT = 6;
const HOME_BOT_LIMIT = 3;

export type CommandPaletteTab = "all" | "bots" | "threads" | "commands";

export interface CommandPaletteItem {
  readonly key: string;
  readonly kind: "action" | "project" | "thread" | "bot";
  /**
   * Where a command is listed when nothing is typed. `start` leads the palette, `projects` closes
   * its project list, and `settings` always comes last.
   */
  readonly group?: "start" | "projects" | "thread" | "bots" | "go" | "settings";
  /** The project a row starts a thread in; its icon leads the row. */
  readonly project?: EnvironmentProject;
  readonly title: string;
  readonly detail?: string;
  readonly searchTerms: ReadonlyArray<string>;
  /** Thread rows rank by match quality and use instead of by `searchTerms`. */
  readonly threadSearch?: ThreadSearchSubject;
  /** Listed last in its group, as the thread already open. */
  readonly secondary?: boolean;
  readonly run: () => void;
}

export interface CommandPaletteResult extends CommandPaletteItem {
  /** Heads the first row of each section; empty for rows that need no heading. */
  readonly section: string;
  /** Listed because its messages match; the row shows the message snippet. */
  readonly fromMessages?: boolean;
  /** Title ranges the query matched, for highlighting. */
  readonly titleRanges?: ReadonlyArray<SearchRange>;
  /** Shown in place of the detail when the match is not in the title. */
  readonly matchHint?: SearchMatchHint;
}

function inTab(item: CommandPaletteItem, tab: CommandPaletteTab): boolean {
  switch (tab) {
    case "all":
      return true;
    case "bots":
      return item.kind === "bot" || item.group === "bots";
    case "threads":
      return item.kind !== "bot" && item.group !== "bots";
    case "commands":
      return item.kind === "action";
  }
}

/** What is most likely wanted next, first; settings and appearance stay at the bottom. */
function homeResults(
  items: ReadonlyArray<CommandPaletteItem>,
  tab: CommandPaletteTab,
  m: M,
): CommandPaletteResult[] {
  const section = (title: string, rows: ReadonlyArray<CommandPaletteItem>) =>
    rows.map((item): CommandPaletteResult => ({ ...item, section: title }));
  const actions = (group: CommandPaletteItem["group"]) =>
    items.filter((item) => item.kind === "action" && item.group === group);
  const ofKind = (kind: CommandPaletteItem["kind"]) => items.filter((item) => item.kind === kind);
  const settings = section(m(msg("Settings")), actions("settings"));
  if (tab === "commands") {
    return [
      ...section(m(msg("Start")), [...actions("start"), ...actions("projects")]),
      ...section(m(msg("This thread")), actions("thread")),
      ...section(m(msg("Go to")), actions("go")),
      ...section(m(msg("Bots")), actions("bots")),
      ...settings,
    ];
  }
  if (tab === "bots") {
    return [
      ...section(m(msg({ context: "verb, heads bots to message" })`Message`), ofKind("bot")),
      ...section(m(msg("Bots")), actions("bots")),
    ];
  }
  const start = actions("start");
  const leading = new Set(
    start.flatMap(({ project }) => (project ? [`${project.environmentId}:${project.id}`] : [])),
  );
  const projects = ofKind("project").filter(
    ({ project }) => !project || !leading.has(`${project.environmentId}:${project.id}`),
  );
  return [
    ...section("", start),
    ...section(m(msg("New thread in")), [
      ...projects.slice(0, HOME_PROJECT_LIMIT),
      ...(projects.length > HOME_PROJECT_LIMIT ? actions("projects") : []),
    ]),
    ...section(
      m(msg("Recent threads")),
      ofKind("thread")
        .filter((item) => !item.secondary)
        .slice(0, HOME_THREAD_LIMIT),
    ),
    ...(tab === "all"
      ? section(
          m(msg({ context: "verb, heads bots to message" })`Message`),
          ofKind("bot").slice(0, HOME_BOT_LIMIT),
        )
      : []),
    ...settings.slice(0, 2),
  ];
}

/**
 * The rows of the phone and tablet palettes, in the order web's palette lists them. Titles come
 * before message text, and a leading ">" searches commands only.
 */
export function commandPaletteResults(
  input: {
    readonly items: ReadonlyArray<CommandPaletteItem>;
    readonly query: string;
    readonly tab: CommandPaletteTab;
    /** Threads with matching messages, cut to what the palette shows; see `nextShownOrder`. */
    readonly messageMatchKeys?: ReadonlyArray<string>;
    readonly messageMatches?:
      | ReadonlyMap<string, { readonly quality?: number | undefined }>
      | undefined;
    /** Offered when nothing already carries the name that was typed. */
    readonly createProject?: CommandPaletteItem | null;
    readonly now: number;
  },
  m: M = mSource,
): CommandPaletteResult[] {
  const { messageMatches, now } = input;
  const actionsOnly = input.query.startsWith(">");
  const tab = actionsOnly ? "commands" : input.tab;
  const query = foldSearchQuery(actionsOnly ? input.query.slice(1) : input.query);
  const candidates = input.items.filter((item) => inTab(item, tab));
  if (!query) return homeResults(candidates, tab, m);

  const sections = {
    action: m(msg("Commands")),
    thread: m(msg("Threads")),
    project: m(msg("New thread in")),
    bot: m(msg("Bots")),
  };
  // On equal match classes, groups keep this order, as on web.
  const kinds = ["action", "thread", "project", "bot"] as const;
  const groups = rankSearchGroups(
    kinds.map((kind) => ({ group: kind, items: candidates.filter((item) => item.kind === kind) })),
    (
      item,
      options,
    ): (SearchTermsMatch & { explain?: () => SearchMatchHint | undefined }) | null => {
      const match = item.threadSearch
        ? scoreThreadSearch(query, item.threadSearch, now, options)
        : scoreSearchTerms(query, [item.title, ...item.searchTerms], options);
      // The open thread, listed last, does not decide where its group sits.
      return match && item.secondary ? { ...match, groupQuality: 0 } : match;
    },
  );
  const threadsMatch = groups.some(({ group }) => group === "thread");
  const results = groups.flatMap(({ group, ranked }) =>
    [...ranked]
      .sort(
        (left, right) =>
          Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false),
      )
      .slice(
        0,
        group === "thread"
          ? PALETTE_THREAD_LIMIT
          : threadsMatch
            ? PALETTE_SECONDARY_LIMIT
            : undefined,
      )
      .map(({ item, match }): CommandPaletteResult => {
        const matchHint = match.explain?.();
        return {
          ...item,
          section: sections[group],
          titleRanges: match.ranges,
          ...(matchHint ? { matchHint } : {}),
        };
      }),
  );
  if (tab === "bots" || tab === "commands") return results;

  const { createProject } = input;
  if (
    createProject &&
    query.length > 2 &&
    !results.some((item) => foldSearchQuery(item.title) === query)
  ) {
    results.push({ ...createProject, section: m(msg("New project")) });
  }
  const listed = new Set(results.map((item) => item.key));
  const threadByKey = new Map(
    candidates.flatMap((item) => (item.kind === "thread" ? [[item.key, item] as const] : [])),
  );
  const isPhrase = (key: string) => isMessagePhraseMatch(messageMatches?.get(key)?.quality);
  const keys = input.messageMatchKeys ?? [];
  for (const key of [...keys.filter(isPhrase), ...keys.filter((key) => !isPhrase(key))]) {
    const item = threadByKey.get(key);
    if (item && !listed.has(key)) {
      results.push({ ...item, section: m(msg("In messages")), fromMessages: true });
    }
  }
  return results;
}

export function nextPaletteIndex(index: number, direction: -1 | 1, count: number): number {
  return count === 0 ? 0 : (index + direction + count) % count;
}
