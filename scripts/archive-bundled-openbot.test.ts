// oxlint-disable effecttsgo/node-builtin-import -- Packages a real archive from an owned fixture.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import JSZip from "jszip";
import { expect, it } from "vite-plus/test";

const archiveBundledOpenbot: (
  directory: string,
  resolveArchiver?: () => Promise<string>,
) => Promise<boolean> = NodeModule.createRequire(import.meta.url)("./archive-bundled-openbot.cjs");

const withRuntime = async (run: (directory: string) => Promise<void>) => {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "sled-openbot-archive-"));
  try {
    await NodeFSP.mkdir(NodePath.join(directory, "OpenBot/resources"), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(directory, "OpenBot/OpenBot.exe"), "signed executable");
    await NodeFSP.writeFile(NodePath.join(directory, "OpenBot/resources/app.asar"), "engine");
    await NodeFSP.writeFile(NodePath.join(directory, "runtime-manifest.json"), '{"version":1}');
    await run(directory);
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
};

it("replaces the loose runtime with one archive described by the manifest", () =>
  withRuntime(async (directory) => {
    expect(await archiveBundledOpenbot(directory)).toBe(true);
    expect((await NodeFSP.readdir(directory)).sort()).toEqual([
      "OpenBot.zip",
      "runtime-manifest.json",
    ]);
    const bytes = await NodeFSP.readFile(NodePath.join(directory, "OpenBot.zip"));
    const manifest = JSON.parse(
      await NodeFSP.readFile(NodePath.join(directory, "runtime-manifest.json"), "utf8"),
    );
    expect(manifest).toEqual({
      version: 1,
      archive: {
        name: "OpenBot.zip",
        size: bytes.length,
        sha256: NodeCrypto.createHash("sha256").update(bytes).digest("hex"),
        executable: "OpenBot/OpenBot.exe",
      },
    });
    const archive = await JSZip.loadAsync(bytes);
    expect(await archive.file("OpenBot/OpenBot.exe")?.async("string")).toBe("signed executable");
    expect(await archive.file("OpenBot/resources/app.asar")?.async("string")).toBe("engine");
    expect(await archiveBundledOpenbot(directory)).toBe(false);
  }));

it("keeps the loose runtime when archiving fails", () =>
  withRuntime(async (directory) => {
    await expect(
      archiveBundledOpenbot(directory, async () => NodePath.join(directory, "missing-7za")),
    ).rejects.toThrow();
    expect(await NodeFSP.readdir(NodePath.join(directory, "OpenBot"))).toContain("OpenBot.exe");
  }));
