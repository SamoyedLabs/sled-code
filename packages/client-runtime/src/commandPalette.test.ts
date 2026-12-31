import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { commandPaletteResults, type CommandPaletteItem } from "./commandPalette.ts";
import type { EnvironmentProject } from "./state/models.ts";

const NOW = Date.UTC(2026, 9, 23);

const project = (id: string) =>
  ({ environmentId: EnvironmentId.make("mac"), id: ProjectId.make(id) }) as EnvironmentProject;

function item(
  key: string,
  title: string,
  kind: CommandPaletteItem["kind"],
  extra: Partial<CommandPaletteItem> = {},
): CommandPaletteItem {
  return {
    key,
    title,
    kind,
    searchTerms: [],
    ...(kind === "thread" ? { threadSearch: { title, activityAt: NOW } } : {}),
    run: () => {},
    ...extra,
  };
}

const items = [
  item("settings", "Open settings", "action", { group: "settings", searchTerms: ["preferences"] }),
  item("terminal", "Open terminal", "action", { group: "thread" }),
  item("newThread", "New thread in Web", "action", { group: "start", project: project("web") }),
  item("newProject", "New project", "action", { group: "start", searchTerms: ["create"] }),
  item("web", "Web", "project", { project: project("web") }),
  item("mobile", "Mobile app", "project", {
    project: project("mobile"),
    searchTerms: ["/workspaces/mobile"],
  }),
  item("open", "The open thread", "thread", { secondary: true }),
  item("layout", "Mobile app layout", "thread"),
  item("keyboard", "Keyboard shortcuts", "thread"),
  item("fable", "Fable", "bot"),
];
const keys = (input: Partial<Parameters<typeof commandPaletteResults>[0]>) =>
  commandPaletteResults({ items, query: "", tab: "threads", now: NOW, ...input }).map(
    (entry) => entry.key,
  );

describe("commandPaletteResults", () => {
  it("opens on what to start, then other projects and recent threads, with settings last", () => {
    expect(keys({})).toEqual([
      "newThread",
      "newProject",
      "mobile",
      "layout",
      "keyboard",
      "settings",
    ]);
    expect(keys({ tab: "all" })).toContain("fable");
    expect(keys({ tab: "bots" })).toEqual(["fable"]);
    expect(keys({ tab: "commands" })).toEqual(["newThread", "newProject", "terminal", "settings"]);
  });

  it("ranks like the web palette, whole words first, with every token required", () => {
    // A thread active today outranks a project that matches as well, but not
    // one whose whole name was typed.
    expect(keys({ query: "mobile" })).toEqual(["layout", "mobile"]);
    expect(keys({ query: " MOBILE app " })).toEqual(["mobile", "layout"]);
    expect(keys({ query: "keyboard short" })).toEqual(["keyboard"]);
  });

  it("keeps threads found by title above threads that only mention the phrase", () => {
    expect(
      keys({
        query: "keyboard",
        createProject: item("create", "Create project “keyboard”", "action"),
        messageMatchKeys: ["layout", "keyboard"],
        messageMatches: new Map([
          ["layout", { quality: 0.9 }],
          ["keyboard", { quality: 0.9 }],
        ]),
      }),
    ).toEqual(["keyboard", "create", "layout"]);
  });
});
