import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { act, render, stubGlobal } from "../../test/render";
import { CommandPalette } from "./CommandPaletteHost";
import { toastManager } from "./ui/toast";
import { openCommandPalette } from "../commandPaletteBus";
import { DraftId } from "../composerDraftStore";
import { primaryServerKeybindingsAtom } from "../state/server";
import { filesystemEnvironment } from "../state/filesystem";
import { projectEnvironment } from "../state/projects";
import * as Option from "effect/Option";
import { sourceControlEnvironment } from "../state/sourceControl";

const createdProject = {
  _tag: "Success",
  value: { projectId: "project-created", workspaceRoot: "/workspace/new-project" },
} as const;

const readyProvider: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-13T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};

const scopes = vi.hoisted(() => ({
  denied: undefined as string | undefined,
  sourceControl: undefined as unknown,
  isBrowsePending: false,
  lookupRepository: vi.fn(),
  hasRemote: false,
  projects: [] as EnvironmentProject[],
  localProviders: [] as ServerProvider[],
  remoteProviders: [] as ServerProvider[],
  browse: vi.fn().mockResolvedValue({ _tag: "Success", value: { entries: [] } }),
  moveWorkspace: vi.fn().mockResolvedValue({ _tag: "Success" }),
  leastBusy: null as string | null,
  createNewProject:
    vi.fn<
      (command?: { readonly environmentId: EnvironmentId }) => Promise<typeof createdProject>
    >(),
  openDraft: vi.fn<(projectRef?: ReturnType<typeof scopeProjectRef>) => Promise<void>>(),
  addProject:
    vi.fn<
      (command?: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly projectId: ProjectId; readonly workspaceRoot: string };
      }) => Promise<{ _tag: "Success"; value: Partial<EnvironmentProject> }>
    >(),
  waitForProject: vi.fn<() => Promise<EnvironmentProject | undefined>>(),
  hasLinkedMachine: false,
  publishRepository: vi.fn<(command: unknown) => void>(),
}));
const setup = (deniedScope?: string, sourceControl?: unknown, isBrowsePending = false) => {
  scopes.denied = deniedScope;
  scopes.sourceControl = sourceControl;
  scopes.hasRemote = false;
  scopes.hasLinkedMachine = false;
  scopes.publishRepository.mockClear();
  scopes.projects = [];
  scopes.localProviders = [readyProvider];
  scopes.remoteProviders = [readyProvider];
  scopes.leastBusy = null;
  scopes.browse.mockClear();
  scopes.moveWorkspace.mockClear();
  scopes.createNewProject.mockReset().mockResolvedValue(createdProject);
  scopes.openDraft.mockReset().mockResolvedValue(undefined);
  scopes.addProject.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { id: ProjectId.make("project-cloned") },
  });
  scopes.isBrowsePending = isBrowsePending;
  scopes.waitForProject.mockReset().mockResolvedValue(undefined);
};

vi.mock("@effect/atom-react", async (original) => ({
  ...(await original<typeof import("@effect/atom-react")>()),
  useAtomValue: (atom: unknown) =>
    atom === primaryServerKeybindingsAtom ? DEFAULT_RESOLVED_KEYBINDINGS : [],
}));
vi.mock("./ProjectFavicon", async (original) => ({
  ...(await original<typeof import("./ProjectFavicon")>()),
  ProjectFavicon: () => null,
}));
vi.mock("../hooks/useTheme", () => ({
  useRenderedAppearance: () => "light",
  useTheme: () => ({ theme: "t3-chat", resolvedTheme: "light", appearanceMode: "light" }),
}));
vi.mock("../hooks/useCustomThemes", () => ({ useCustomThemes: () => [] }));
vi.mock("../hooks/useEnvironmentTheme", () => ({ useEnvironmentThemeDefinitions: () => [] }));
vi.mock("../hooks/useSettings", async (original) => ({
  ...(await original<typeof import("../hooks/useSettings")>()),
  useClientSettings: () => ({
    ...DEFAULT_CLIENT_SETTINGS,
    loadBalancingEnabled: scopes.leastBusy !== null,
  }),
  useUpdateEnvironmentSettings: () => () => undefined,
}));
vi.mock("../hooks/useLoadBalancedEnvironment", () => ({
  useLoadBalancedEnvironment: () => ({
    refresh: () => undefined,
    refreshSelection: async () => scopes.leastBusy,
    pending: false,
    environmentId: scopes.leastBusy,
    evaluatedAt: 0,
    resources:
      scopes.leastBusy === null
        ? []
        : ["local", "remote"].map((environmentId) => ({
            environmentId,
            resources: {
              sampledAt: 0,
              cpuUtilization: environmentId === scopes.leastBusy ? 0.1 : 0.9,
              cpuCount: 8,
              availableMemoryBytes: 8e9,
              totalMemoryBytes: 16e9,
            },
            receivedAt: 0,
            alwaysOn: true,
            pending: false,
            failed: false,
          })),
    failed: false,
  }),
}));
vi.mock("../hooks/useScratchProject", () => ({
  useScratchProject: () => ({
    scratchEnvironmentId: () => null,
    scratchWorkspaceRootFor: () => null,
  }),
}));
vi.mock("../hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    handleNewThread: scopes.openDraft,
  }),
  useNewThreadHandler: () => async () => undefined,
}));
vi.mock("../hooks/useOpenPanelPullRequestUrl", () => ({ useOpenPanelPullRequestUrl: () => null }));
vi.mock("../connection/useDesktopLocalBootstraps", () => ({ useDesktopLocalBootstraps: () => [] }));
vi.mock("../state/use-atom-command", () => ({
  // The add-project destination step starts a clone and follows its project id.
  useAtomCommand: (command: unknown) =>
    command === projectEnvironment.createNew
      ? scopes.createNewProject
      : command === projectEnvironment.create
        ? scopes.addProject
        : command === projectEnvironment.moveThreadWorkspace
          ? scopes.moveWorkspace
          : command === sourceControlEnvironment.publishRepository
            ? async (input: unknown) => {
                scopes.publishRepository(input);
                return {
                  _tag: "Success",
                  value: { repository: { nameWithOwner: "" }, remoteUrl: "" },
                };
              }
            : async () => ({ _tag: "Success", value: { projectId: "project-cloned" } }),
}));
vi.mock("../state/peerLinks", async (original) => ({
  ...(await original<typeof import("../state/peerLinks")>()),
  useUnsavedLinkedMachines: () =>
    scopes.hasLinkedMachine && !scopes.hasRemote
      ? [{ environmentId: "remote", label: "Build machine", viaEnvironmentId: "local" }]
      : [],
  usePairLinkedMachine: () => async () => {
    scopes.hasRemote = true;
    return { type: "connected" };
  },
}));
vi.mock("../state/use-atom-query-runner", () => ({
  // Doubles as the add-project folder scan, which finds nothing to track.
  useAtomQueryRunner: (family: unknown) =>
    family === sourceControlEnvironment.repository ? scopes.lookupRepository : scopes.browse,
}));
vi.mock("../state/environments", async (original) => ({
  ...(await original<typeof import("../state/environments")>()),
  useEnvironments: () => ({
    environments: [
      {
        environmentId: "local",
        label: "Local",
        connection: { phase: "connected" },
        entry: { target: { _tag: "PrimaryConnectionTarget" } },
        serverConfig: {
          environment: { platform: { os: "linux" }, capabilities: { projectCloneTracking: true } },
          settings: { addProjectBaseDirectory: "/workspace/" },
          newProjectsRoot: "/workspace/",
          providers: [],
        },
      },
      ...(scopes.hasRemote
        ? [
            {
              environmentId: "remote",
              label: "Build machine",
              connection: { phase: "connected" },
              entry: { target: { _tag: "BearerConnectionTarget", connectionId: "saved:remote" } },
              serverConfig: {
                environment: { platform: { os: "linux" }, capabilities: {} },
                settings: { addProjectBaseDirectory: "/remote/" },
                newProjectsRoot: "/remote/",
                providers: scopes.remoteProviders,
              },
            },
          ]
        : []),
    ],
  }),
  usePrimaryEnvironmentId: () => "local",
  useEnvironmentProviders: () =>
    new Map([
      ["local", scopes.localProviders],
      ["remote", scopes.remoteProviders],
    ]),
}));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  useProjects: () => scopes.projects,
  usePaletteThreadShells: () => [],
  readVisibleThreadShells: () => [],
  useHiddenThreadKeys: () => new Set(),
  useAnyEnvironmentHiding: () => false,
  useEnvironmentThreadRefs: () => [],
  useServerConfigs: () => new Map(),
  useProjectOrganizationEnvironmentIds: () => new Set(),
  waitForProject: scopes.waitForProject,
}));
vi.mock("../state/queries", async (original) => ({
  ...(await original<typeof import("../state/queries")>()),
  useThreadSearch: (_environmentIds: unknown, query: string) => ({
    matches: [],
    query,
    isPending: false,
    isSettled: true,
    failed: false,
  }),
}));
vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  useEnvironmentScope: (_environmentId: unknown, scope: string) => scope !== scopes.denied,
  readEnvironmentScope: () => true,
}));
vi.mock("../state/filesystem", async (original) => ({
  ...(await original<typeof import("../state/filesystem")>()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock("../state/query", async (original) => ({
  ...(await original<typeof import("../state/query")>()),
  useEnvironmentQuery: (atom: unknown) => {
    const remoteBrowse = (partialPath: string) =>
      filesystemEnvironment.browse({
        environmentId: EnvironmentId.make("remote"),
        input: { partialPath },
      });
    const data =
      scopes.hasRemote && atom === remoteBrowse("/remote/")
        ? { parentPath: "/remote", entries: [{ name: "app", fullPath: "/remote/app" }] }
        : scopes.hasRemote && atom === remoteBrowse("/remote/app/")
          ? { parentPath: "/remote/app", entries: [] }
          : scopes.sourceControl;
    return { data, isLoading: false, isPending: scopes.isBrowsePending };
  },
}));
vi.mock("./settings/useAvailableSettingsSearchItems", () => ({
  useAvailableSettingsSearchItems: () => [],
}));

async function submitProjectAdd(source: string, input: string, draftId?: DraftId) {
  await act(() => openCommandPalette({ open: "add-project", ...(draftId && { draftId }) }));
  await page.getByText(source, { exact: true }).click();
  await page.getByRole("combobox").fill(input);
  await userEvent.keyboard("{Enter}");
}

const environmentId = EnvironmentId.make("local");

it("rejects a picked POSIX folder whose name ends in a space instead of adding its sibling", async () => {
  setup();
  scopes.projects = [
    {
      id: ProjectId.make("demo"),
      environmentId,
      title: "demo",
      workspaceRoot: "/workspace/demo",
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-12-13T00:00:00.000Z",
      updatedAt: "2026-12-13T00:00:00.000Z",
    },
  ];
  using _bridge = stubGlobal("desktopBridge", {
    getWslState: async () => null,
    pickFolder: async () => "/workspace/demo ",
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  using toast = vi.spyOn(toastManager, "add");
  await act(() => openCommandPalette({ open: "add-project" }));
  await page.getByText("Local folder", { exact: true }).click();
  await act(() =>
    (page.getByRole("button", { name: /Open in/ }).element() as HTMLButtonElement).click(),
  );

  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        description:
          "This folder's name ends in whitespace, which project paths cannot keep. Rename the folder, then choose it again.",
      }),
    ),
  );
  expect(scopes.addProject).not.toHaveBeenCalled();
  expect(scopes.openDraft).not.toHaveBeenCalled();
});

it.each([
  {
    submits: ["next", "right"],
    replies: [
      ["next", 0],
      ["right", 1],
    ],
    opens: "right",
  },
] as const)("opens only the newest folder when replies arrive %j", async (row) => {
  setup();
  const pending = new Map<string, PromiseWithResolvers<void>>();
  scopes.addProject.mockImplementation(async (command) => {
    if (!command) throw new Error("Missing create command");
    const reply = Promise.withResolvers<void>();
    pending.set(command.input.workspaceRoot, reply);
    await reply.promise;
    return { _tag: "Success", value: { id: command.input.projectId } };
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  const [first, ...rest] = row.submits;
  await submitProjectAdd("Local folder", `/workspace/${first}`);
  for (const name of rest) {
    await page.getByRole("combobox").fill(`/workspace/${name}`);
    await userEvent.keyboard("{Enter}");
  }
  for (const [name, opens] of row.replies) {
    await act(async () => {
      const reply = pending.get(`/workspace/${name}`);
      reply?.resolve();
      await reply?.promise;
    });
    expect(scopes.openDraft).toHaveBeenCalledTimes(opens);
  }
  const creates = scopes.addProject.mock.calls.map(([command]) => command);
  expect(creates.map((command) => [command?.environmentId, command?.input.workspaceRoot])).toEqual([
    [environmentId, "/workspace/next"],
    [environmentId, "/workspace/right"],
  ]);
  const opened = creates.find(
    (command) => command?.input.workspaceRoot === `/workspace/${row.opens}`,
  );
  expect(scopes.openDraft).toHaveBeenLastCalledWith(
    expect.objectContaining({ environmentId, projectId: opened?.input.projectId }),
  );
});

it("creates a project named in the search on the least busy machine", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.leastBusy = "remote";
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ query: "Invoices" }));
  await page.getByRole("option", { name: "Create project “Invoices”" }).click();
  await expect
    .element(page.getByRole("option", { name: /Auto balance/ }))
    .toMatchTextContent("Build machine");
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(scopes.createNewProject).toHaveBeenCalledWith(
      expect.objectContaining({ environmentId: "remote" }),
    ),
  );
});

it("lists the only connected machine and connects a linked one picked for the project", async () => {
  setup();
  scopes.hasLinkedMachine = true;
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ query: "new project" }));
  await page.getByRole("option", { name: /^New project/ }).click();
  await expect.element(page.getByRole("option", { name: /^This device/ })).toBeVisible();
  await page.getByRole("option", { name: /^Build machine/ }).click();

  // The pointer still rests on the machine row; Enter creates all the same.
  await page.getByRole("combobox", { name: "Project name" }).fill("Invoices");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(scopes.createNewProject).toHaveBeenCalledWith(
      expect.objectContaining({ environmentId: "remote" }),
    ),
  );
});

it("publishes a new project as publicly as picked", async () => {
  setup(undefined, {
    versionControlSystems: [],
    sourceControlProviders: [
      {
        kind: "github",
        label: "GitHub",
        status: "available",
        version: Option.none(),
        installHint: "",
        detail: Option.none(),
        auth: {
          status: "authenticated",
          account: Option.some("example"),
          host: Option.none(),
          detail: Option.none(),
        },
      },
    ],
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ query: "new project" }));
  await page.getByRole("option", { name: /^New project/ }).click();
  await page.getByText("Public", { exact: true }).click();
  await page.getByRole("combobox", { name: "Project name" }).fill("Invoices");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(scopes.publishRepository).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ provider: "github", visibility: "public" }),
      }),
    ),
  );
});

it.each(["new project", "clone", "open folder"])("leads with New project for %s", async (query) => {
  setup();
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ query }));
  await expect.element(page.getByRole("option").first()).toMatchTextContent(/^New project/);
  await expect
    .element(page.getByRole("option", { name: /^Create project/ }))
    .not.toBeInTheDocument();
});

const checkout = {
  id: ProjectId.make("demo-local"),
  environmentId,
  title: "demo",
  workspaceRoot: "/workspace/demo",
  repositoryIdentity: {
    canonicalKey: "github.com/example/demo",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/example/demo.git",
    },
  },
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-12-13T00:00:00.000Z",
  updatedAt: "2026-12-13T00:00:00.000Z",
} satisfies EnvironmentProject;

it("starts threads and projects on a machine with a usable provider", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.localProviders = [];
  const usable = {
    ...checkout,
    id: ProjectId.make("demo-remote"),
    environmentId: EnvironmentId.make("remote"),
    workspaceRoot: "/remote/demo",
  };
  scopes.projects = [checkout, usable];
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ open: "new-thread-in" }));
  await page.getByRole("option", { name: /demo/ }).click();
  await vi.waitFor(() =>
    expect(scopes.openDraft).toHaveBeenCalledWith(scopeProjectRef(usable.environmentId, usable.id)),
  );

  await act(() => openCommandPalette({ query: "Invoices" }));
  await page.getByRole("option", { name: "Create project “Invoices”" }).click();
  await expect
    .element(page.getByRole("option", { name: /^This device/ }))
    .toMatchTextContent("No AI provider set up");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(scopes.createNewProject).toHaveBeenCalledWith(
      expect.objectContaining({ environmentId: "remote" }),
    ),
  );
});

it("clones a pasted repository onto the least busy machine", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.leastBusy = "remote";
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ query: "https://github.com/example/demo" }));
  await expect.element(page.getByRole("option").first()).toMatchTextContent("Clone example/demo");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("option", { name: /^Auto balance/ }))
    .toHaveAttribute("data-highlighted");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("combobox")).toHaveValue("/remote/demo");
  await expect.element(page.getByText(/^To Build machine/)).toBeVisible();
});

it("points at the project that already has the name", async () => {
  setup();
  scopes.projects = [checkout];
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ query: "new project" }));
  await page.getByRole("option", { name: /^New project/ }).click();
  await page.getByRole("combobox").fill("Demo");
  await page.getByRole("option", { name: /demo/ }).click();
  await vi.waitFor(() =>
    expect(scopes.openDraft).toHaveBeenCalledWith(scopeProjectRef(environmentId, checkout.id)),
  );
  expect(scopes.createNewProject).not.toHaveBeenCalled();
});
