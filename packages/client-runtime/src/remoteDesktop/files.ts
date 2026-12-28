// oxlint-disable effecttsgo/global-timers -- A transfer's stall deadline belongs to its data channel, outside an Effect runtime.
export const desktopFileLimit = 2 ** 30;
const readSize = 256 * 1024;
/**
 * How much of a file may be underway. SCTP would fill every queue on the way, which holds up the
 * picture and what is typed, and it takes many seconds to recover from what a full queue drops.
 */
const firstWindow = 16 * 1024;
const largestWindow = 512 * 1024;

/** What a transfer needs from a data channel, so that a host can carry one some other way. */
export interface DesktopFilesChannel {
  binaryType: BinaryType;
  readonly readyState: RTCDataChannelState;
  send(data: string): void;
  send(data: ArrayBuffer): void;
  addEventListener(
    type: string,
    listener: (event: MessageEvent<unknown>) => void,
    options?: AddEventListenerOptions,
  ): void;
  removeEventListener(type: string, listener: (event: MessageEvent<unknown>) => void): void;
}
export interface DesktopFile {
  readonly name: string;
  readonly size: number;
  readonly read: (offset: number, length: number) => Promise<ArrayBuffer>;
  readonly close?: () => void;
}
export interface DesktopFileSink {
  readonly write: (chunk: ArrayBuffer) => Promise<void> | void;
  readonly finish: () => Promise<void> | void;
  readonly abort: () => void;
}
export type DesktopFileProgress = (fraction: number) => void;
type Result = "done" | "failed" | "none" | "cancelled";
type Transfer = { finish: (result: Result) => void; progress: DesktopFileProgress } & (
  | { kind: "requested" }
  | { kind: "opening" }
  | {
      kind: "sending";
      file: DesktopFile;
      started: boolean;
      sent: number;
      confirmed: number;
      /** The pieces on their way, each with everything that was underway once it left. */
      pieces: { size: number; at: number; underway: number }[];
      window: number;
      /** How long the network takes for a piece, in milliseconds, and the bytes it carries in one. */
      trip: number;
      speed: number;
      /** How long the last pieces took. */
      last: number[];
      wake?: () => void;
    }
  | {
      kind: "receiving";
      sink: DesktopFileSink;
      size: number;
      count: number;
      tail: Promise<void>;
    }
);

function parseHeader(data: string) {
  if (data.length > 2048) return;
  try {
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== "object" || !("file" in value)) return;
    const file = value.file;
    if (
      file &&
      typeof file === "object" &&
      "name" in file &&
      typeof file.name === "string" &&
      "size" in file &&
      typeof file.size === "number" &&
      Number.isInteger(file.size) &&
      file.size >= 0 &&
      file.size <= desktopFileLimit
    )
      return { name: file.name, size: file.size };
  } catch {
    return;
  }
}

/** A name that stays inside the folder it is saved to, on every platform. */
export function safeFileName(name: string) {
  const clean = Array.from(name, (ch) =>
    ch < " " || ch === "\x7f" ? "" : '<>:"/\\|?*'.includes(ch) ? "_" : ch,
  )
    .join("")
    .replace(/[. ]+$/, "")
    .replace(/^[. ]+/, "_");
  if (!clean || new TextEncoder().encode(clean).length > 200) return;
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? "_" + clean : clean;
}

/**
 * One transfer at a time in either direction. The sender announces a file, waits for "ready",
 * streams the bytes and waits for "done". The receiver says "more" for every piece it has
 * stored, and that lets the sender go on. "get" asks the computer for the file copied on it.
 */
export function bindDesktopFiles(
  channel: DesktopFilesChannel,
  signal: AbortSignal,
  endpoint: {
    readonly accept: (
      name: string,
      size: number,
      requested: boolean,
    ) => Promise<DesktopFileSink | null> | DesktopFileSink | null;
    readonly provide?: () => Promise<DesktopFile | null>;
  },
) {
  let active: Transfer | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** How many milliseconds of a file may wait in the network. The computer's go the way of the picture. */
  const queue = endpoint.provide ? 20 : 50;
  channel.binaryType = "arraybuffer";

  const say = (message: string) => {
    if (channel.readyState === "open") channel.send(message);
  };
  const end = (result: Result, reply?: string) => {
    const transfer = active;
    if (!transfer) return;
    active = undefined;
    clearTimeout(timer);
    if (transfer.kind === "sending") {
      transfer.file.close?.();
      transfer.wake?.();
    }
    if (transfer.kind === "receiving" && result !== "done") transfer.sink.abort();
    if (reply) say(reply);
    if (result === "done") transfer.progress(1);
    transfer.finish(result);
  };
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => end("failed", "cancel"), 30_000);
  };

  const stream = async (transfer: Extract<Transfer, { kind: "sending" }>) => {
    const { file } = transfer;
    let read = new ArrayBuffer(0);
    let start = 0;
    while (transfer.sent < file.size) {
      if (transfer.sent - transfer.confirmed >= transfer.window) {
        await new Promise<void>((resolve) => (transfer.wake = resolve));
        if (active !== transfer) return;
        continue;
      }
      if (start === read.byteLength) {
        read = await file.read(transfer.sent, Math.min(readSize, file.size - transfer.sent));
        if (active !== transfer) return;
        if (!read.byteLength) throw new DOMException("The file changed", "NotReadableError");
        start = 0;
      }
      const piece = read.slice(
        start,
        start + Math.min(16_384, Math.max(2_048, transfer.window >> 3)),
      );
      channel.send(piece);
      start += piece.byteLength;
      transfer.sent += piece.byteLength;
      transfer.pieces.push({
        size: piece.byteLength,
        at: performance.now(),
        underway: transfer.sent - transfer.confirmed,
      });
    }
  };
  const confirm = (transfer: Extract<Transfer, { kind: "sending" }>) => {
    const piece = transfer.pieces.shift();
    if (!piece) return;
    transfer.confirmed += piece.size;
    const took = Math.max(1, performance.now() - piece.at);
    // One that went alone waited for no other, so the network itself takes that long now.
    transfer.trip = piece.underway === piece.size ? took : Math.min(transfer.trip, took);
    // All that was underway with it has arrived as well. A single late piece says little.
    transfer.speed = Math.max(piece.underway / took, transfer.speed * 0.99);
    // A lost packet holds up the pieces behind it, but not the last of them. A queue makes them all late.
    transfer.last = [...transfer.last.slice(-3), took];
    const late = Math.min(...transfer.last) > transfer.trip + 20;
    transfer.window = Math.min(
      largestWindow,
      transfer.speed * (transfer.trip * (late ? 1 : 2) + queue),
    );
    transfer.progress(transfer.confirmed / transfer.file.size);
    transfer.wake?.();
  };
  const offer = (file: DesktopFile, progress: DesktopFileProgress, finish: Transfer["finish"]) => {
    active = {
      kind: "sending",
      file,
      started: false,
      sent: 0,
      confirmed: 0,
      pieces: [],
      window: firstWindow,
      trip: Infinity,
      speed: 0,
      last: [],
      progress,
      finish,
    };
    touch();
    say(JSON.stringify({ file: { name: file.name, size: file.size } }));
  };

  const receive = async (header: { name: string; size: number }) => {
    const request = active?.kind === "requested" ? active : undefined;
    if (active && !request) return say("failed");
    const opening: Transfer = {
      kind: "opening",
      progress: request?.progress ?? (() => {}),
      finish: request?.finish ?? (() => {}),
    };
    active = opening;
    touch();
    const sink = await Promise.resolve(
      endpoint.accept(header.name, header.size, request !== undefined),
    ).catch(() => null);
    if (active !== opening) {
      sink?.abort();
      return;
    }
    if (!sink) return end("failed", "failed");
    active = {
      ...opening,
      kind: "receiving",
      sink,
      size: header.size,
      count: 0,
      tail: Promise.resolve(),
    };
    say("ready");
    if (!header.size) complete(active);
  };
  const complete = (transfer: Extract<Transfer, { kind: "receiving" }>) => {
    transfer.tail = transfer.tail
      .then(() => transfer.sink.finish())
      .then(
        () => {
          if (active === transfer) end("done", "done");
        },
        () => {
          if (active === transfer) end("failed", "failed");
        },
      );
  };

  channel.addEventListener(
    "message",
    ({ data }: MessageEvent<unknown>) => {
      if (data instanceof ArrayBuffer) {
        const transfer = active;
        if (transfer?.kind !== "receiving") return;
        transfer.count += data.byteLength;
        if (transfer.count > transfer.size) return end("failed", "failed");
        touch();
        transfer.tail = transfer.tail.then(async () => {
          await transfer.sink.write(data);
          if (active === transfer) say("more");
        });
        transfer.tail.catch(() => {
          if (active === transfer) end("failed", "failed");
        });
        transfer.progress(transfer.count / transfer.size);
        if (transfer.count === transfer.size) complete(transfer);
        return;
      }
      if (typeof data !== "string") return;
      const transfer = active;
      switch (data) {
        case "ready":
          if (transfer?.kind === "sending" && !transfer.started) {
            transfer.started = true;
            touch();
            stream(transfer).catch(() => {
              if (active === transfer) end("failed", "cancel");
            });
          }
          return;
        case "more":
          if (transfer?.kind !== "sending") return;
          touch();
          return confirm(transfer);
        case "done":
          if (transfer?.kind === "sending" && transfer.started) end("done");
          return;
        case "none":
          if (transfer?.kind === "requested") end("none");
          return;
        case "failed":
        case "cancel":
          return end("failed");
        case "get": {
          if (transfer || !endpoint.provide) return say("none");
          const opening: Transfer = { kind: "opening", progress: () => {}, finish: () => {} };
          active = opening;
          void endpoint
            .provide()
            .catch(() => null)
            .then((file) => {
              if (active !== opening) return file?.close?.();
              active = undefined;
              if (file && file.size <= desktopFileLimit)
                offer(
                  file,
                  () => {},
                  () => {},
                );
              else {
                file?.close?.();
                say("none");
              }
            });
          return;
        }
        default: {
          const header = parseHeader(data);
          if (header) void receive(header);
        }
      }
    },
    { signal },
  );
  channel.addEventListener("close", () => end("failed"), { signal });
  signal.addEventListener("abort", () => end("failed"), { once: true });

  const begin = (start: (finish: (result: Result) => void) => void) =>
    active || signal.aborted || channel.readyState !== "open"
      ? Promise.resolve<Result>("failed")
      : new Promise<Result>(start);
  return {
    send: (file: DesktopFile, progress: DesktopFileProgress) =>
      file.size > desktopFileLimit
        ? Promise.resolve<Result>("failed")
        : begin((finish) => offer(file, progress, finish)),
    request: (progress: DesktopFileProgress) =>
      begin((finish) => {
        active = { kind: "requested", progress, finish };
        touch();
        say("get");
      }),
    cancel: () => end("failed", "cancel"),
  };
}
export type DesktopFileResult = Result;
export type DesktopFiles = ReturnType<typeof bindDesktopFiles>;
