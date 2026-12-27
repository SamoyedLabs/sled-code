import "~/index.css";

import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { LAST_USED_PROJECT_STORAGE_KEY } from "../hooks/useHandleNewThread";
import { removeLocalStorageItem } from "../hooks/useLocalStorage";
import { makeThreadFixture } from "../test-fixtures";
import type { Project, Thread } from "../types";
import { CommandPalette } from "./CommandPalette";

const entities = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<Project>,
  threads: [] as ReadonlyArray<Thread>,
  activeThread: undefined as Thread | undefined,
  handleNewThread: vi.fn(async () => undefined),
}));
vi.mock("../state/server", async (original) => {
  const actual = await original<typeof import("../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const { THREAD_JUMP_KEYBINDING_COMMANDS } = await import("@t3tools/contracts");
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
});
