import type { TaskFolderError } from "@t3tools/contracts/workspaceFolders";

import type * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";

export type WorktreeCheckError =
  | ThreadLaunch.ThreadLaunchBaseRefError
  | ThreadLaunch.ThreadLaunchBranchExistsError
  | ThreadLaunch.ThreadLaunchBranchConflictError
  | ThreadLaunch.ThreadLaunchNotRepositoryError
  | ThreadLaunch.ThreadLaunchRepositoryUnusableError
  | TaskFolderError;

export function worktreeCheckHint(
  error: WorktreeCheckError,
  strategy: { readonly startFromOrigin?: boolean | undefined },
  mode: "launch" | "delegate" = "launch",
): string {
  if (error._tag === "TaskFolderError")
    return mode === "delegate"
      ? 'Use isolation: "shared" to work in the parent\'s folder.'
      : "Pass `repositories` paths from the project's tracked Git folders.";
  if (error._tag === "ThreadLaunchRepositoryUnusableError")
    return mode === "delegate"
      ? 'Fix the repository\'s Git configuration, or use isolation: "shared".'
      : `Fix the repository's Git configuration, or use workspaceStrategy: {type: "root"}.`;
  if (error._tag === "ThreadLaunchNotRepositoryError")
    return mode === "delegate"
      ? 'Use isolation: "shared" to work in the parent\'s folder.'
      : `Use workspaceStrategy: {type: "root"}, or pass the projectId of a Git repository.`;
  if (error._tag === "ThreadLaunchBranchExistsError")
    return "Pass a branch name that does not exist yet, or omit branch to get a generated name.";
  if (error._tag === "ThreadLaunchBranchConflictError") {
    const sibling = error.branch.replaceAll("/", "-");
    return `Use a name that does not nest under or contain an existing branch${
      sibling === error.branch ? "" : `, such as "${sibling}"`
    }.`;
  }
  return `Pass a branch, tag, or commit that exists there${
    strategy.startFromOrigin === true
      ? "; no remote of the project has it either."
      : ", or set startFromOrigin:true if it exists only on a remote."
  }`;
}
