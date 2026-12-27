import {
  bindDesktopFiles,
  type DesktopFilesChannel,
} from "@t3tools/client-runtime/remote-desktop/files";

/** `WindowsFiles.handle`, called directly or from the sandboxed renderer. */
export type WindowsFileOperation = (
  operation: string,
  a?: unknown,
  b?: unknown,
) => Promise<unknown>;

export function bindWindowsFiles(
  channel: DesktopFilesChannel,
  signal: AbortSignal,
  file: WindowsFileOperation,
) {
  const end = () => void file("end").catch(() => {});
  bindDesktopFiles(channel, signal, {
    accept: async (name, size) =>
      (await file("accept", name, size)) === true
        ? {
            write: async (chunk) => void (await file("write", chunk)),
            finish: async () => void (await file("finish")),
            abort: end,
          }
        : null,
    provide: async () => {
      const found = await file("provide");
      if (
        !found ||
        typeof found !== "object" ||
        !("name" in found && typeof found.name === "string") ||
        !("size" in found && typeof found.size === "number")
      )
        return null;
      return {
        name: found.name,
        size: found.size,
        read: async (offset, length) => {
          const bytes = await file("read", offset, length);
          if (!(bytes instanceof ArrayBuffer)) throw new DOMException("Could not read");
          return bytes;
        },
        close: end,
      };
    },
  });
}
