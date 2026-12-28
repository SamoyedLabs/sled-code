// oxlint-disable effecttsgo/node-builtin-import -- Exercises the Electron host's real files.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { WindowsFiles } from "./WindowsFiles.ts";

let root = "";
beforeEach(async () => {
  root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "sled-files-"));
});
afterEach(() => NodeFSP.rm(root, { recursive: true, force: true }));
const bytes = (text: string) => Uint8Array.from(Buffer.from(text)).buffer;

it("keeps received files in the folder, whole, without replacing one", async () => {
  const folder = NodePath.join(root, "Downloads");
  const files = new WindowsFiles(folder, async () => undefined);
  const send = async (name: string, text: string) => {
    expect(await files.handle("accept", name, text.length)).toBe(true);
    await files.handle("write", bytes(text));
    await files.handle("finish");
  };
  await send("..\\..\\a.txt", "first");
  await send("..\\..\\a.txt", "second");
  await send("con", "device");
  expect(await NodeFSP.readFile(NodePath.join(folder, "__.._a.txt"), "utf8")).toBe("first");
  expect(await NodeFSP.readFile(NodePath.join(folder, "__.._a (2).txt"), "utf8")).toBe("second");
  expect(await NodeFSP.readFile(NodePath.join(folder, "_con"), "utf8")).toBe("device");

  await files.handle("accept", "partial.bin", 10);
  await files.handle("write", bytes("half"));
  await expect(files.handle("finish")).rejects.toThrow();
  await files.handle("accept", "abandoned.bin", 10);
  await files.close();
  const names = await NodeFSP.readdir(folder);
  // Outside Windows the origin mark is a plain file next to the partial one.
  expect(names.filter((name) => !name.endsWith(":Zone.Identifier")).toSorted()).toEqual([
    "__.._a (2).txt",
    "__.._a.txt",
    "_con",
  ]);
  await expect(files.handle("accept", "late.bin", 1)).rejects.toThrow();
});

it("only reads the file copied on the computer", async () => {
  const path = NodePath.join(root, "copied.txt");
  await NodeFSP.writeFile(path, "contents");
  let copied: string | undefined;
  const files = new WindowsFiles(root, async () => copied);
  expect(await files.handle("provide", path, undefined)).toBe(null);
  copied = root;
  expect(await files.handle("provide")).toBe(null);
  copied = path;
  expect(await files.handle("provide")).toEqual({
    name: "copied.txt",
    size: 8,
  });
  const chunk = await files.handle("read", 3, 100);
  expect(chunk instanceof ArrayBuffer && Buffer.from(chunk).toString()).toBe("tents");
  await files.close();
});
