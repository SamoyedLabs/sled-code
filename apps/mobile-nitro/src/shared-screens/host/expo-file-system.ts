import { randomUUID, toArrayBuffer } from "../../platform/native.ts";
import { fileUriToPath, pathToFileUri, sledKit } from "./sledKit.ts";

type PathPart = string | Directory | File;

function joinPath(parts: ReadonlyArray<PathPart>): string {
  return parts
    .map((part) => (typeof part === "string" ? fileUriToPath(part) : part.path))
    .join("/")
    .replace(/\/{2,}/g, "/")
    .replace(/(?<=.)\/$/, "");
}

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Runs a native transfer that the caller's signal can cancel. */
async function transfer<Result>(
  signal: AbortSignal | undefined,
  run: (id: string) => Promise<Result>,
): Promise<Result> {
  signal?.throwIfAborted();
  const id = randomUUID();
  const cancel = () => sledKit().cancelTransfer(id);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    return await run(id);
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export const FileMode = { ReadOnly: "r" } as const;
export const UploadType = { BINARY_CONTENT: 0 } as const;

export class Directory {
  readonly path: string;

  constructor(...parts: PathPart[]) {
    this.path = joinPath(parts);
  }
  get uri(): string {
    return pathToFileUri(this.path);
  }
  get name(): string {
    return fileName(this.path);
  }
  get exists(): boolean {
    const info = sledKit().fileInfo(this.path);
    return info.exists && info.isDirectory;
  }
  list(): Array<Directory | File> {
    return sledKit()
      .listDirectory(this.path)
      .map((name) => {
        const path = `${this.path}/${name}`;
        return sledKit().fileInfo(path).isDirectory ? new Directory(path) : new File(path);
      });
  }
  create(_options?: { readonly intermediates?: boolean; readonly idempotent?: boolean }): void {
    sledKit().createDirectory(this.path);
  }
  delete(): void {
    sledKit().deleteFile(this.path);
  }
}

class FileHandle {
  private offset = 0;
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }
  async readBytes(length: number): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = new Uint8Array(await sledKit().readFileRange(this.path, this.offset, length));
    this.offset += bytes.length;
    return bytes;
  }
  close(): void {}
}

interface UploadOptions {
  readonly httpMethod?: "POST" | "PUT";
  readonly uploadType?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

export class File {
  readonly path: string;

  constructor(...parts: PathPart[]) {
    this.path = joinPath(parts);
  }
  get uri(): string {
    return pathToFileUri(this.path);
  }
  get name(): string {
    return fileName(this.path);
  }
  get exists(): boolean {
    const info = sledKit().fileInfo(this.path);
    return info.exists && !info.isDirectory;
  }
  get size(): number {
    return sledKit().fileInfo(this.path).size;
  }
  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await sledKit().readFile(this.path));
  }
  async text(): Promise<string> {
    return new TextDecoder().decode(await this.bytes());
  }
  create(options?: { readonly overwrite?: boolean; readonly intermediates?: boolean }): void {
    if (this.exists && options?.overwrite !== true) throw new Error("The file already exists.");
    sledKit().writeTextFileSync(this.path, "");
  }
  write(
    contents: string | Uint8Array,
    options?: { readonly encoding?: "utf8" | "base64" },
  ): void | Promise<void> {
    if (options?.encoding === "base64") {
      const bytes = Uint8Array.from(atob(String(contents)), (char) => char.charCodeAt(0));
      return sledKit().writeFile(this.path, toArrayBuffer(bytes));
    }
    if (typeof contents === "string") sledKit().writeTextFileSync(this.path, contents);
    else return sledKit().writeFile(this.path, toArrayBuffer(contents));
  }
  delete(): void {
    sledKit().deleteFile(this.path);
  }
  copy(target: File): Promise<void> {
    return sledKit().copyFile(this.path, target.path);
  }
  move(target: File): Promise<void> {
    return sledKit().moveFile(this.path, target.path);
  }
  open(_mode?: string): FileHandle {
    return new FileHandle(this.path);
  }
  async upload(
    url: string,
    options: UploadOptions = {},
  ): Promise<{ readonly status: number; readonly body: string }> {
    const result = await transfer(options.signal, (id) =>
      sledKit().uploadFile(
        id,
        options.httpMethod ?? "POST",
        url,
        this.path,
        { ...options.headers },
        () => {},
      ),
    );
    return JSON.parse(result) as { status: number; body: string };
  }
  static async downloadFileAsync(
    url: string,
    target: File,
    options: { readonly signal?: AbortSignal } = {},
  ): Promise<File> {
    await transfer(options.signal, (id) =>
      sledKit().downloadFile(id, url, target.path, {}, () => {}),
    );
    return target;
  }
}

export const Paths = {
  get document(): Directory {
    return new Directory(sledKit().documentDirectory());
  },
  get cache(): Directory {
    return new Directory(sledKit().cacheDirectory());
  },
};
