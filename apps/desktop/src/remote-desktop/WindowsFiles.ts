// oxlint-disable effecttsgo/node-builtin-import -- Files belong to the Electron host's native session, outside an Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { desktopFileLimit, safeFileName } from "@t3tools/client-runtime/remote-desktop/files";

const partSuffix = ".sled-part";
type Open =
  | {
      kind: "receiving";
      handle: NodeFSP.FileHandle;
      part: string;
      name: string;
      size: number;
      count: number;
    }
  | { kind: "sending"; handle: NodeFSP.FileHandle; size: number };

/**
 * Disk side of one stream's transfers. The sandboxed renderer never names a path: files arrive
 * in one folder, and only a file copied on this computer during the session can leave.
 */
export class WindowsFiles {
  private open: Open | undefined;
  private busy = false;
  private closed = false;
  private readonly folder: string;
  private readonly copied: () => Promise<string | undefined>;
  constructor(folder: string, copied: WindowsFiles["copied"]) {
    this.folder = folder;
    this.copied = copied;
  }

  async handle(operation: unknown, a?: unknown, b?: unknown): Promise<unknown> {
    if (operation === "end") return this.end();
    if (this.closed || this.busy) throw new DOMException("The transfer ended");
    this.busy = true;
    try {
      switch (operation) {
        case "accept":
          return await this.accept(a, b);
        case "write":
          return await this.write(a);
        case "finish":
          return await this.finish();
        case "provide":
          return await this.provide();
        case "read":
          return await this.read(a, b);
      }
    } catch (error) {
      this.busy = false;
      await this.end();
      throw error;
    } finally {
      this.busy = false;
    }
  }

  private async accept(name: unknown, size: unknown) {
    if (this.open) return false;
    if (typeof name !== "string" || typeof size !== "number" || !Number.isInteger(size))
      return false;
    const safe = safeFileName(name);
    if (!safe || size < 0 || size > desktopFileLimit) return false;
    await NodeFSP.mkdir(this.folder, { recursive: true });
    // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- A private temporary name for one transfer.
    const part = NodePath.join(this.folder, "." + crypto.randomUUID() + partSuffix);
    const handle = await NodeFSP.open(part, "wx");
    if (this.closed) {
      await handle.close();
      await NodeFSP.rm(part, { force: true });
      return false;
    }
    this.open = { kind: "receiving", handle, part, name: safe, size, count: 0 };
    return true;
  }

  private async write(chunk: unknown) {
    const file = this.open;
    if (file?.kind !== "receiving" || !(chunk instanceof ArrayBuffer))
      throw new DOMException("No transfer");
    if (file.count + chunk.byteLength > file.size) throw new DOMException("Too many bytes");
    await file.handle.writeFile(new Uint8Array(chunk));
    file.count += chunk.byteLength;
  }

  private async finish() {
    const file = this.open;
    if (file?.kind !== "receiving" || file.count !== file.size)
      throw new DOMException("Incomplete");
    await file.handle.close();
    // Windows asks before it runs a file marked as coming from another computer.
    await NodeFSP.writeFile(file.part + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\n").catch(
      () => {},
    );
    const { name, ext } = NodePath.parse(file.name);
    for (let copy = 1; copy < 1000; copy++) {
      const target = NodePath.join(this.folder, copy === 1 ? file.name : `${name} (${copy})${ext}`);
      try {
        // rename() overwrites. Claiming the name first never replaces a file already there.
        await (await NodeFSP.open(target, "wx")).close();
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "EEXIST") continue;
        throw error;
      }
      try {
        await NodeFSP.rename(file.part, target);
      } catch (error) {
        await NodeFSP.rm(target, { force: true });
        throw error;
      }
      this.open = undefined;
      return true;
    }
    throw new DOMException("No free name");
  }

  private async provide() {
    if (this.open) return null;
    const path = await this.copied();
    if (!path || !NodePath.isAbsolute(path)) return null;
    const handle = await NodeFSP.open(path, "r");
    const info = await handle.stat();
    if (this.closed || !info.isFile() || info.size > desktopFileLimit) {
      await handle.close();
      return null;
    }
    this.open = { kind: "sending", handle, size: info.size };
    return { name: NodePath.basename(path), size: info.size };
  }

  private async read(offset: unknown, length: unknown) {
    const file = this.open;
    if (
      file?.kind !== "sending" ||
      typeof offset !== "number" ||
      typeof length !== "number" ||
      !Number.isInteger(offset) ||
      !Number.isInteger(length) ||
      offset < 0 ||
      length < 1 ||
      length > 1024 * 1024
    )
      throw new DOMException("No transfer");
    const bytes = new Uint8Array(length);
    const { bytesRead } = await file.handle.read(bytes, 0, length, offset);
    return bytes.buffer.slice(0, bytesRead);
  }

  private async end() {
    const file = this.open;
    this.open = undefined;
    if (!file) return;
    await file.handle.close().catch(() => {});
    if (file.kind === "receiving") await NodeFSP.rm(file.part, { force: true }).catch(() => {});
  }
  async close() {
    this.closed = true;
    await this.end();
  }
}
