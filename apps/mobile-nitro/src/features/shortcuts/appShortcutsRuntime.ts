import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import { type AppLink, parseAppLink } from "../../navigation/appLinks.ts";
import { activeNavigationRouteAtom, openAppLink } from "../../navigation/rootNavigation.ts";
import type { AppShortcutItem } from "app-t3platform";

import { t3Platform } from "../../platform/native.ts";
import { environmentCatalog } from "../../state/environments.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadShells } from "../../state/threads.ts";
import {
  buildAppShortcutItems,
  createRecentThreadShortcuts,
  shortcutHref,
  type RecentThreadShortcut,
} from "./appShortcuts.ts";

const SHORTCUTS_FILE = "recent-thread-shortcuts.json";
const INITIAL_SHORTCUT_SYNC_DELAY_MS = 800;

const RecentThreadShortcutSchema = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  title: Schema.String,
});
const ShortcutsFileSchema = Schema.Struct({
  version: Schema.Literal(1),
  recents: Schema.Array(RecentThreadShortcutSchema),
});
const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(ShortcutsFileSchema));
const encodeFile = Schema.encodeSync(Schema.fromJsonString(ShortcutsFileSchema));

async function loadRecentThreadShortcuts(): Promise<ReadonlyArray<RecentThreadShortcut>> {
  const raw = await t3Platform().readCacheFile(SHORTCUTS_FILE);
  if (raw === undefined) return [];
  const parsed = decodeFile(raw);
  return parsed._tag === "Some" ? parsed.value.recents : [];
}

async function saveRecentThreadShortcuts(
  recents: ReadonlyArray<RecentThreadShortcut>,
): Promise<void> {
  await t3Platform().writeCacheFile(SHORTCUTS_FILE, encodeFile({ version: 1, recents }));
}

let botItems: ReadonlyArray<AppShortcutItem> = [];
let botListener: ((href: string) => void) | null = null;

/** The Bots actions of the home screen's menu, which share its places with recent threads. */
export function setBotShortcutItems(items: ReadonlyArray<AppShortcutItem>): void {
  botItems = items;
  republishAppShortcuts();
}

/** Receives the href of a chosen Bots action. Set it before `installAppShortcuts`. */
export function setBotShortcutListener(listener: ((href: string) => void) | null): void {
  botListener = listener;
}

let installedRecents: ReturnType<typeof createRecentThreadShortcuts> | null = null;

/** Republishes current quick actions so localized titles follow the UI language. */
export function republishAppShortcuts(): void {
  installedRecents?.republish();
}

const activeThreadShortcutAtom = Atom.make((get): RecentThreadShortcut | null => {
  const activeRoute = get(activeNavigationRouteAtom);
  if (activeRoute.name !== "Thread" || activeRoute.threadRef === null) return null;
  const ref = activeRoute.threadRef;
  const title = get(environmentThreadShells.threadShellAtom(ref))?.title ?? "";
  return { environmentId: ref.environmentId, threadId: ref.threadId, title };
}).pipe(
  Atom.withEquality(
    (left: RecentThreadShortcut | null, right: RecentThreadShortcut | null) =>
      left === right ||
      (left !== null &&
        right !== null &&
        left.environmentId === right.environmentId &&
        left.threadId === right.threadId &&
        left.title === right.title),
  ),
);

/**
 * Installs app-lifetime quick action handling (cold & warm start) and deferred dynamic shortcut
 * publishing for both iOS and Android.
 */
export function installAppShortcuts(open: (link: AppLink) => void = openAppLink): () => void {
  const platform = t3Platform();
  try {
    platform.setAppShortcutListener((rawHref) => {
      const href = shortcutHref(rawHref);
      if (href === null) return botListener?.(rawHref);
      const link = parseAppLink(href);
      if (link !== null) open(link);
    });
  } catch {}

  let unsubscribeThread: (() => void) | null = null;
  let unsubscribeCatalog: (() => void) | null = null;
  let recents: ReturnType<typeof createRecentThreadShortcuts> | null = null;

  // Defer reading persisted recents & publishing shortcuts past cold launch.
  const initTimer = setTimeout(() => {
    recents = createRecentThreadShortcuts({
      load: loadRecentThreadShortcuts,
      save: saveRecentThreadShortcuts,
      publish: (list) => {
        try {
          platform.setAppShortcuts(buildAppShortcutItems(list, undefined, botItems));
        } catch {}
      },
    });
    installedRecents = recents;
    unsubscribeThread = appAtomRegistry.subscribe(
      activeThreadShortcutAtom,
      (active) => recents?.recordActiveThread(active),
      { immediate: true },
    );
    unsubscribeCatalog = appAtomRegistry.subscribe(
      environmentCatalog.catalogValueAtom,
      (catalog) => {
        if (catalog.isReady) recents?.retainEnvironments(new Set(catalog.entries.keys()));
      },
      { immediate: true },
    );
  }, INITIAL_SHORTCUT_SYNC_DELAY_MS);

  return () => {
    clearTimeout(initTimer);
    if (installedRecents === recents) installedRecents = null;
    unsubscribeThread?.();
    unsubscribeCatalog?.();
    try {
      platform.setAppShortcutListener(undefined);
    } catch {}
  };
}
