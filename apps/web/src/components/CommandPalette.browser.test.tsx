import "~/index.css";

import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { LAST_USED_PROJECT_STORAGE_KEY } from "../hooks/useHandleNewThread";
import { removeLocalStorageItem } from "../hooks/useLocalStorage";
import { makeThreadFixture } from "../test-fixtures";
import type { Project, Thread } from "../types";
import { CommandPalette } from "./CommandPaletteHost";
import { filterCommandPaletteGroups } from "./CommandPalette.logic";

const entities = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<Project>,
  threads: [] as ReadonlyArray<Thread>,
  activeThread: undefined as Thread | undefined,
  handleNewThread: vi.fn(async () => undefined),
  preloadThreadPullRequestsPanel: vi.fn(),
}));
vi.mock("./CommandPalette.logic", { spy: true });
vi.mock("./chat/rightPanelSurfacePreload", async (original) => ({
  ...(await original<typeof import("./chat/rightPanelSurfacePreload")>()),
  preloadThreadPullRequestsPanel: entities.preloadThreadPullRequestsPanel,
}));
vi.mock("../state/server", async (original) => {
  const actual = await original<typeof import("../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const { THREAD_JUMP_KEYBINDING_COMMANDS } = await import("@t3tools/contracts/keybindings");
  // The default jump bindings are desktop-only; these hold in the browser too.
  const jumpBindings = compileResolvedKeybindingsConfig(
    THREAD_JUMP_KEYBINDING_COMMANDS.map((command, index) => ({
      key: `mod+${index + 1}`,
      command,
    })),
  );
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(jumpBindings) };
});
vi.mock("../hooks/useHandleNewThread", async (original) => {
  const actual = await original<typeof import("../hooks/useHandleNewThread")>();
  return {
    ...actual,
    useHandleNewThread: () => ({
      ...actual.useHandleNewThread(),
      activeThread: entities.activeThread,
      handleNewThread: entities.handleNewThread,
    }),
  };
});
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  useProjects: () => entities.projects,
  usePaletteThreadShells: () => entities.threads,
  readVisibleThreadShells: () => entities.threads,
  useServerConfigs: () =>
    new Map([[EnvironmentId.make("local"), { environment: { capabilities: {} }, settings: {} }]]),
}));

function setup(state: Partial<typeof entities> = {}) {
  // Earlier browser test files share this origin's localStorage; a remembered project
  // that is not listed here hides the default "New thread in <project>" row.
  removeLocalStorageItem(LAST_USED_PROJECT_STORAGE_KEY);
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  entities.projects = state.projects ?? [];
  entities.threads = state.threads ?? [];
  entities.activeThread = state.activeThread;
  entities.handleNewThread.mockClear();
  entities.preloadThreadPullRequestsPanel.mockClear();
}

function setupThreadWithLinkedPullRequest() {
  const thread = makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    pullRequests: [
      {
        host: "github.com",
        repository: "acme/app",
        number: 1,
        url: "https://github.com/acme/app/pull/1",
        source: "manual",
        linkedAt: "2026-03-01T00:00:00.000Z",
        snapshot: null,
        stack: null,
      },
    ],
  });
  setup({ threads: [thread], activeThread: thread });
}

function makeProject(title: string): Project {
  return {
    id: ProjectId.make(title),
    environmentId: EnvironmentId.make("local"),
    title,
    workspaceRoot: `/work/${title}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    scripts: [],
  };
}

/** Newest first, so `alpha N` is the Nth search result. */
function makeSearchableThreads(count: number) {
  return Array.from({ length: count }, (_, index) =>
    makeThreadFixture({
      id: ThreadId.make(`alpha-${index}`),
      environmentId: EnvironmentId.make("local"),
      title: `alpha ${index}`,
      updatedAt: new Date(Date.UTC(2026, 2, 1, 0, count - index)).toISOString(),
    }),
  );
}

describe("CommandPalette open intents", () => {
  it("lists projects, then threads, then themes and settings that share the name", async () => {
    const project = makeProject("Sled Code");
    setup({
      projects: [project],
      threads: [
        makeThreadFixture({
          id: ThreadId.make("downloads"),
          environmentId: project.environmentId,
          projectId: project.id,
          title: "Slow downloads",
        }),
      ],
    });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "Sled" });
    await expect
      .element(page.getByRole("option", { name: /Change theme: Sled Code/ }).first())
      .toBeVisible();
    const rows = page
      .getByRole("option")
      .elements()
      .map((row) => row.textContent ?? "");
    const thread = rows.findIndex((row) => row.includes("Slow downloads"));
    expect(thread).toBe(1);
    expect(rows.findIndex((row) => row.includes("Change theme"))).toBeGreaterThan(thread);
    await userEvent.keyboard("{Enter}");

    await vi.waitFor(() =>
      expect(entities.handleNewThread).toHaveBeenCalledWith({
        environmentId: project.environmentId,
        projectId: project.id,
      }),
    );
  });

  it("offers New project second on the opening view", async () => {
    setup({ projects: [makeProject("server"), makeProject("lima")] });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ open: "new-thread-in" });
    await expect.element(page.getByRole("option", { name: /^New thread in/ })).toBeVisible();
    await expect.element(page.getByRole("option").nth(1)).toMatchTextContent(/project/);
  });

  it("numbers filtered All projects rows from 1 and jumps to them", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    setup({ projects: ["server", "lima", "mono", "kernel"].map(makeProject) });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ open: "new-thread-in" });
    await page.getByRole("option", { name: "All projects" }).click();
    await page.getByRole("combobox").fill("li");
    await expect.element(page.getByRole("option", { name: /server/ })).not.toBeInTheDocument();
    await expect.element(page.getByRole("option", { name: /lima/ })).toMatchTextContent("Ctrl1");
    await userEvent.keyboard("{Control>}1{/Control}");

    await vi.waitFor(() =>
      expect(entities.handleNewThread).toHaveBeenCalledWith({
        environmentId: EnvironmentId.make("local"),
        projectId: ProjectId.make("lima"),
      }),
    );
  });

  it("moves from the row Enter would run, and offers to create what All projects lacks", async () => {
    setup({ projects: ["server", "lima", "mono", "kernel"].map(makeProject) });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ open: "new-thread-in" });
    await page.getByRole("option", { name: "All projects" }).click();
    const rows = page.getByRole("option");
    await expect.element(rows.first()).toHaveAttribute("data-highlighted");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(rows.nth(1)).toHaveAttribute("data-highlighted");
    await expect.element(rows.first()).not.toHaveAttribute("data-highlighted");
  });

  it("hides legacy .t3/scratch No project entries and closes the New thread view on Escape", async () => {
    setup({
      projects: [
        makeProject("sled-code"),
        {
          ...makeProject("No project"),
          id: ProjectId.make("legacy-scratch"),
          workspaceRoot: "/Users/alice/.t3/scratch",
        },
        {
          ...makeProject("No project"),
          id: ProjectId.make("win-legacy-scratch"),
          environmentId: EnvironmentId.make("remote-win"),
          workspaceRoot: "C:\\Users\\alice\\.t3\\scratch",
        },
      ],
    });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ open: "new-thread-in" });
    await expect.element(page.getByPlaceholder("Search or start something...")).toBeVisible();
    await expect.element(page.getByRole("option", { name: /sled-code/ })).toBeVisible();
    await expect.element(page.getByRole("option", { name: /No project/ })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Back" })).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByTestId("command-palette")).not.toBeInTheDocument();
  });

  it("lets Shift+Home and Shift+End select text in the search input", async () => {
    setup({ projects: [makeProject("server"), makeProject("lima")] });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "lima" });
    const input = page.getByRole("combobox");
    await expect.element(input).toHaveValue("lima");
    await expect.element(page.getByRole("option", { name: /lima/ }).first()).toBeVisible();
    const element = input.element() as HTMLInputElement;
    element.setSelectionRange(4, 4);

    await userEvent.keyboard("{Shift>}{Home}{/Shift}");
    expect([element.selectionStart, element.selectionEnd]).toEqual([0, 4]);

    element.setSelectionRange(0, 0);
    await userEvent.keyboard("{Shift>}{End}{/Shift}");
    expect([element.selectionStart, element.selectionEnd]).toEqual([0, 4]);
  });

  it("shows the environment label on scratch threads without a project", async () => {
    const environmentId = EnvironmentId.make("remote");
    setup({
      projects: [],
      threads: [
        makeThreadFixture({
          id: ThreadId.make("scratch-thread"),
          environmentId,
          projectId: ProjectId.make("missing-scratch-project"),
          title: "Scratchpad investigation",
          branch: null,
        }),
      ],
    });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "Scratchpad" });

    const option = page.getByRole("option", { name: /Scratchpad investigation/ });
    await expect.element(option).toBeVisible();
    await expect.element(option.getByText("No project · Remote")).toBeVisible();
  });
});

describe("Unified workspace commands", () => {
  it("filters Bots and Commands without leaking unrelated project actions", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    openCommandPalette();
    await page.getByRole("button", { name: "Bots", exact: true }).click();
    await expect.element(page.getByRole("option", { name: "New bot", exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: "Open settings", exact: true }))
      .not.toBeInTheDocument();
    const input = page.getByRole("combobox");
    await input.fill("project");
    await expect
      .element(page.getByRole("option", { name: "Add project...", exact: true }))
      .not.toBeInTheDocument();
    await input.fill("");
    await page.getByRole("button", { name: "Commands", exact: true }).click();
    await expect
      .element(page.getByRole("option", { name: "Open settings", exact: true }))
      .toBeVisible();
  });
  it("cycles search scope tabs directly with Tab and Shift+Tab while keeping input focus", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    openCommandPalette();
    const input = page.getByRole("combobox");
    await expect.element(input).toHaveFocus();
    await expect
      .element(page.getByRole("button", { name: "Threads", exact: true }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.keyboard("{Tab}");
    await expect
      .element(page.getByRole("button", { name: "Commands", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(input).toHaveFocus();

    await userEvent.keyboard("{Tab}");
    await expect
      .element(page.getByRole("button", { name: "All", exact: true }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.keyboard("{Tab}");
    await expect
      .element(page.getByRole("button", { name: "Bots", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByRole("option", { name: "New bot", exact: true })).toBeVisible();

    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect
      .element(page.getByRole("button", { name: "All", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(input).toHaveFocus();
  });

  it("opens on bots, without project rows, from the Bots workspace", async () => {
    setup({ projects: [makeProject("server")] });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    openCommandPalette({ open: "new-bot-chat" });
    await expect.element(page.getByRole("option", { name: "New bot", exact: true })).toBeVisible();
    await expect.element(page.getByRole("option", { name: /server/ })).not.toBeInTheDocument();
  });

  it("opens a Bots control through the same global palette used for Threads", async () => {
    setup();
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);
    openCommandPalette();
    await page.getByRole("button", { name: "Bots", exact: true }).click();
    await page.getByRole("combobox").fill("Bot tasks");
    await page.getByRole("option", { name: "Bot tasks", exact: true }).click();
    await vi.waitFor(() => {
      expect(screen.router?.state.location.pathname).toBe("/bots");
      expect(screen.router?.state.location.search).toMatchObject({ botPage: "tasks" });
    });
  });

  it("preloads the linked items panel when hover after typing highlights its row", async () => {
    setupThreadWithLinkedPullRequest();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({});
    await userEvent.fill(page.getByRole("combobox"), "linked");
    const option = page.getByRole("option", { name: /Show linked items/ });
    await option.hover();

    await expect.element(option).toHaveAttribute("data-highlighted");
    expect(entities.preloadThreadPullRequestsPanel).toHaveBeenCalled();
  });

  it("highlights the first row after typing, and one ArrowDown reaches and preloads the second", async () => {
    setupThreadWithLinkedPullRequest();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({});
    await userEvent.fill(page.getByRole("combobox"), "stack");
    const rows = page.getByRole("option");
    await expect.element(rows.nth(1)).toMatchTextContent("Show linked items");
    await expect.element(rows.first()).toHaveAttribute("data-active");
    expect(entities.preloadThreadPullRequestsPanel).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowDown}");

    await expect.element(rows.nth(1)).toHaveAttribute("data-active");
    await expect.element(rows.first()).not.toHaveAttribute("data-active");
    expect(entities.preloadThreadPullRequestsPanel).toHaveBeenCalled();
  });

  it("moves the highlight without filtering again, and Enter opens the row it reached", async () => {
    setup({ threads: makeSearchableThreads(20) });
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    // Typing would leave a debounced message search to land among the moves.
    openCommandPalette({ query: "alpha" });
    const rows = page.getByRole("option", { name: /alpha/ });
    // The first move also records that the user reached the results.
    await rows.nth(1).hover();
    await expect.element(rows.nth(1)).toHaveAttribute("data-active");

    const filterPasses = vi.mocked(filterCommandPaletteGroups);
    filterPasses.mockClear();
    await rows.nth(2).hover();
    await expect.element(rows.nth(2)).toHaveAttribute("data-active");
    await userEvent.keyboard("{ArrowDown>15/}");

    const active = page.getByRole("option", { name: /alpha 17/ });
    await expect.element(active).toHaveAttribute("data-active");
    await expect.element(active).toBeInViewport();
    expect(document.querySelectorAll('[role="option"][data-active]')).toHaveLength(1);
    expect(filterPasses.mock.calls.length, "redundant palette filter passes").toBe(0);

    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/local/alpha-17"));
  });

  it.each([
    { name: "opens the typed thread", text: "alpha 7", opens: "/local/alpha-7" },
    {
      name: "keeps a mouse choice that still matches",
      settled: "alpha",
      text: "alpha 1",
      hover: /alpha 12/,
      opens: "/local/alpha-12",
    },
  ])("Enter before the rows follow the text $name", async (row) => {
    const { settled = "", text, hover, opens } = row;
    setup({ projects: [makeProject("server")], threads: makeSearchableThreads(20) });
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);
    openCommandPalette({ query: settled });
    const oldRow = page.getByRole("option", { name: hover ?? /New thread in server/ });
    await expect.element(oldRow).toBeVisible();
    const oldRowElement = oldRow.element();

    // One task: the browser gets no chance to render the deferred rows between the events.
    const input = page.getByRole("combobox").element() as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setValue.call(input, text);
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    if (hover) oldRowElement.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );

    await expect.element(oldRow).not.toBeInTheDocument();
    expect(entities.handleNewThread).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe(opens));
  });
});
