import type { SidebarProjectGroupingMode } from "@t3tools/contracts/settings";
import { chosenNotificationIcon, initialsNotificationIcon } from "@t3tools/shared/notificationIcon";
import * as Equal from "effect/Equal";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { buildHomeProjectScopes, homeProjectIconFallbacksByKey } from "./homeProjectScopes.ts";
import type { EnvironmentProject } from "./models.ts";

// A cold start resolves favicons one by one.
const SETTLE = "2 seconds";

/**
 * Keeps each project's icon in a folder the iPhone's notification extension can read, because the
 * extension runs without the app or a connection to the host.
 * `native/notification-service/NotificationService.swift` reads these files.
 */
export function createNotificationProjectIcons(input: {
  readonly projectsAtom: Atom.Atom<ReadonlyArray<EnvironmentProject>>;
  readonly projectGroupingModeAtom: Atom.Atom<SidebarProjectGroupingMode>;
  /** The project's favicon as base64, null when it has none, undefined while that is unknown. */
  readonly favicon: (
    read: <A>(atom: Atom.Atom<A>) => A,
    project: EnvironmentProject,
  ) => string | null | undefined;
}) {
  const filesAtom = Atom.make((get): ReadonlyMap<string, string> => {
    const projects = get(input.projectsAtom);
    const fallbacks = homeProjectIconFallbacksByKey(
      buildHomeProjectScopes({
        projects,
        environmentId: null,
        projectGroupingMode: get(input.projectGroupingModeAtom),
      }),
    );
    const iconFor = (project: EnvironmentProject) => {
      for (const source of [
        project,
        ...(fallbacks.get(`${project.environmentId}:${project.id}`) ?? []),
      ]) {
        const chosen = chosenNotificationIcon(project.title, source.projectIcon);
        if (chosen) return chosen;
        const image = input.favicon(get, source);
        if (image === undefined) return null;
        if (image !== null) return { image };
      }
      return initialsNotificationIcon(project.title);
    };
    return new Map(
      projects.flatMap((project) => {
        const icon = iconFor(project);
        return icon ? [[fileName(project), JSON.stringify(icon)] as const] : [];
      }),
    );
  }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("notification-project-icons"));
  const settledFilesAtom = filesAtom.pipe(Atom.debounce(SETTLE));

  return {
    filesAtom,
    /** Writes each icon once it settles and again when it changes, until the returned stop runs. */
    keepWritten(
      registry: AtomRegistry.AtomRegistry,
      write: (name: string, contents: string) => void,
    ): () => void {
      let written: ReadonlyMap<string, string> = new Map();
      return registry.subscribe(
        settledFilesAtom,
        (files) => {
          for (const [name, contents] of files) {
            if (written.get(name) !== contents) write(name, contents);
          }
          written = files;
        },
        { immediate: true },
      );
    },
  };
}

function fileName(project: EnvironmentProject): string {
  return `${`${project.environmentId}.${project.id}`.replaceAll(/[^A-Za-z0-9._-]/g, "_")}.json`;
}
