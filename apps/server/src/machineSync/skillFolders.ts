// oxlint-disable effecttsgo/node-builtin-import -- copies symlinks, modes and Dirents, which Effect's FileSystem does not expose together
// Personal skills as MachineSync copies them. `~/.agents/skills` usually holds the files and the
// agents' own folders link to it, so a skill carries the links that point into it.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as NodeCrypto from "node:crypto";
import type * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

export const SKILL_ROOTS = [".agents/skills", ".claude/skills", ".codex/skills"] as const;
const SkillRoot = Schema.Literals(SKILL_ROOTS);
type SkillRoot = typeof SkillRoot.Type;

const LEFT_OUT = new Set([".git", "node_modules", "__pycache__", ".DS_Store", ".venv"]);
/** Before compression. */
const MAX_SKILL_BYTES = 20 * 1024 * 1024;

const RelativePath = Schema.String.check(
  Schema.makeFilter((path: string) =>
    path !== "" &&
    !path.includes("\\") &&
    !path.startsWith("/") &&
    path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
      ? true
      : "Expected a path inside the skill.",
  ),
);
const SkillName = RelativePath.check(Schema.isPattern(/^[^/]+$/));

export const SkillPayload = Schema.Struct({
  root: SkillRoot,
  name: SkillName,
  files: Schema.Array(
    Schema.Struct({ path: RelativePath, executable: Schema.Boolean, base64: Schema.String }),
  ),
  /** Links to the skill, or to a folder inside it, from the skill folders. `path` "" is the skill. */
  links: Schema.Array(
    Schema.Struct({
      root: SkillRoot,
      name: SkillName,
      path: Schema.Union([RelativePath, Schema.Literal("")]),
    }),
  ),
});
export type SkillPayload = typeof SkillPayload.Type;

export class SkillFolderError extends Schema.TaggedError<SkillFolderError>()("SkillFolderError", {
  cause: Schema.Defect(),
}) {}

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new SkillFolderError({ cause }) });

interface SkillFile {
  readonly path: string;
  readonly executable: boolean;
  readonly bytes: number;
  readonly modified: number;
}

interface FoundSkill {
  readonly root: SkillRoot;
  readonly name: string;
  readonly folder: string;
  readonly links: SkillPayload["links"];
  /** Undefined when it is over the size limit or cannot be read. */
  readonly files: ReadonlyArray<SkillFile> | undefined;
}

const hasCode = (cause: unknown, code: string) =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === code;

async function listFiles(folder: string): Promise<ReadonlyArray<SkillFile> | undefined> {
  const files: Array<SkillFile> = [];
  let total = 0;
  const pending = [""];
  for (let relative = pending.pop(); relative !== undefined; relative = pending.pop()) {
    for (const entry of await NodeFSP.readdir(NodePath.join(folder, relative), {
      withFileTypes: true,
    })) {
      if (LEFT_OUT.has(entry.name) || entry.name.includes("\\")) continue;
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) pending.push(path);
      if (!entry.isFile()) continue;
      const stat = await NodeFSP.lstat(NodePath.join(folder, path));
      total += stat.size;
      if (total > MAX_SKILL_BYTES) return undefined;
      files.push({
        path,
        executable: (stat.mode & 0o100) !== 0,
        bytes: stat.size,
        modified: stat.mtimeMs,
      });
    }
  }
  return files.toSorted((left, right) => (left.path < right.path ? -1 : 1));
}

/** Every skill folder with a SKILL.md, and which of the roots exist. Links are not skills. */
export const findSkills = (home: string) =>
  attempt(async () => {
    const roots: Array<SkillRoot> = [];
    const seen = new Set<string>();
    const folders: Array<{ root: SkillRoot; name: string; folder: string; real: string }> = [];
    const links: Array<{ root: SkillRoot; name: string; target: string }> = [];
    for (const root of SKILL_ROOTS) {
      const directory = NodePath.join(home, root);
      let entries: ReadonlyArray<NodeFS.Dirent>;
      try {
        // Some people link one agent's skill folder to another's.
        const real = await NodeFSP.realpath(directory);
        if (seen.has(real)) continue;
        seen.add(real);
        entries = await NodeFSP.readdir(directory, { withFileTypes: true });
      } catch (cause) {
        if (hasCode(cause, "ENOENT")) continue;
        throw cause;
      }
      roots.push(root);
      for (const { name, ...entry } of entries.map((entry) => ({
        name: entry.name,
        link: entry.isSymbolicLink(),
        folder: entry.isDirectory(),
      }))) {
        if (name.startsWith(".") || name.includes("\\")) continue;
        const folder = NodePath.join(directory, name);
        if (entry.link) {
          const target = await NodeFSP.realpath(folder).catch(() => undefined);
          if (target !== undefined) links.push({ root, name, target });
        } else if (entry.folder) {
          const isSkill = await NodeFSP.access(NodePath.join(folder, "SKILL.md")).then(
            () => true,
            () => false,
          );
          if (isSkill) folders.push({ root, name, folder, real: await NodeFSP.realpath(folder) });
        }
      }
    }
    const skills: Array<FoundSkill> = [];
    for (const { root, name, folder, real } of folders) {
      skills.push({
        root,
        name,
        folder,
        files: await listFiles(folder).catch(() => undefined),
        links: links.flatMap((link) =>
          link.target === real || link.target.startsWith(real + NodePath.sep)
            ? [
                {
                  root: link.root,
                  name: link.name,
                  path: NodePath.relative(real, link.target).split(NodePath.sep).join("/"),
                },
              ]
            : [],
        ),
      });
    }
    return { roots, skills };
  });

/** Changes whenever a file, its permissions or a link does, without reading any file. */
export const skillStamp = (skill: FoundSkill) =>
  JSON.stringify([
    skill.links,
    skill.files?.map((file) => [file.path, file.executable, file.bytes, file.modified]),
  ]);

export const readSkill = (skill: FoundSkill) =>
  attempt(async (): Promise<SkillPayload> => ({
    root: skill.root,
    name: skill.name,
    links: skill.links,
    files: await Promise.all(
      (skill.files ?? []).map(async ({ path, executable }) => ({
        path,
        executable,
        base64: (await NodeFSP.readFile(NodePath.join(skill.folder, path))).toString("base64"),
      })),
    ),
  }));

/** Moves what is there aside instead of deleting it, so a bad copy never costs the user files. */
async function setAside(folder: string, keepIn: string): Promise<void> {
  await NodeFSP.mkdir(keepIn, { recursive: true, mode: 0o700 });
  const kept = NodePath.join(keepIn, `${NodePath.basename(folder)}-${NodeCrypto.randomUUID()}`);
  try {
    await NodeFSP.rename(folder, kept);
  } catch (cause) {
    if (hasCode(cause, "ENOENT")) return;
    if (!hasCode(cause, "EXDEV")) throw cause;
    await NodeFSP.cp(folder, kept, { recursive: true });
    await NodeFSP.rm(folder, { recursive: true });
  }
}

const isLink = (path: string) =>
  NodeFSP.lstat(path).then(
    (stat) => stat.isSymbolicLink(),
    () => false,
  );

/** False when a link to somewhere else is in the way, such as a skill the user is working on. */
export const writeSkill = (home: string, skill: SkillPayload, keepIn: string) =>
  attempt(async () => {
    const directory = NodePath.join(home, skill.root);
    const folder = NodePath.join(directory, skill.name);
    if (await isLink(folder)) return false;
    await NodeFSP.mkdir(directory, { recursive: true });
    const incoming = await NodeFSP.mkdtemp(NodePath.join(directory, ".incoming-"));
    try {
      for (const file of skill.files) {
        const path = NodePath.join(incoming, file.path);
        await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
        await NodeFSP.writeFile(path, Buffer.from(file.base64, "base64"), {
          mode: file.executable ? 0o755 : 0o644,
        });
      }
      await NodeFSP.chmod(incoming, 0o755);
      await setAside(folder, keepIn);
      await NodeFSP.rename(incoming, folder);
    } finally {
      await NodeFSP.rm(incoming, { recursive: true, force: true });
    }
    for (const link of skill.links) {
      const from = NodePath.join(home, link.root, link.name);
      await NodeFSP.mkdir(NodePath.dirname(from), { recursive: true });
      const target = NodePath.relative(NodePath.dirname(from), NodePath.join(folder, link.path));
      // Whatever already has that name stays.
      await NodeFSP.symlink(target, from, "dir").catch(() => undefined);
    }
    return true;
  });

export const removeSkill = (
  home: string,
  skill: { readonly root: SkillRoot; readonly name: string },
  keepIn: string,
) =>
  attempt(async () => {
    const folder = NodePath.join(home, skill.root, skill.name);
    if (await isLink(folder)) return;
    await setAside(folder, keepIn);
    // Links into it now lead nowhere.
    for (const root of SKILL_ROOTS) {
      const directory = NodePath.join(home, root);
      for (const name of await NodeFSP.readdir(directory).catch(() => [])) {
        const path = NodePath.join(directory, name);
        if (!(await isLink(path))) continue;
        const target = NodePath.resolve(directory, await NodeFSP.readlink(path));
        if (target === folder || target.startsWith(folder + NodePath.sep)) await NodeFSP.rm(path);
      }
    }
  });
