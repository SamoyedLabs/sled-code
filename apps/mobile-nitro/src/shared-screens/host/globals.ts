import { WebSocket as NitroWebSocket } from "nitro-networking";

import { openHeaderSocket } from "../../platform/webSocket.ts";
import { Connection } from "../../platform/webSocketConnection.ts";

type Handler = Parameters<Connection["addEventListener"]>[1];

/** The global WebSocket of React Native, which apps/mobile's browser and dictation views open. */
class HostWebSocket extends Connection {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  /** Binary messages always arrive as an ArrayBuffer. */
  binaryType = "arraybuffer";
  onopen: Handler | null = null;
  onmessage: Handler | null = null;
  onerror: Handler | null = null;
  onclose: Handler | null = null;

  constructor(url: string, protocols: string | readonly string[] = []) {
    const requested = [protocols].flat().join(", ");
    super(
      requested === ""
        ? new NitroWebSocket(url)
        : openHeaderSocket(url, { "Sec-WebSocket-Protocol": requested }),
    );
    this.addEventListener("open", (event) => this.onopen?.(event));
    this.addEventListener("message", (event) => this.onmessage?.(event));
    this.addEventListener("error", (event) => this.onerror?.(event));
    this.addEventListener("close", (event) => this.onclose?.(event));
  }
}

/** Copies plain data: objects, arrays and primitives. */
function clonePlain<A>(value: A): A {
  if (Array.isArray(value)) return value.map(clonePlain) as A;
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, clonePlain(entry)]),
  ) as A;
}

function timeoutSignal(milliseconds: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("The operation timed out.")), milliseconds);
  return controller.signal;
}

/** The globals React Native has and Nitro UI lacks that apps/mobile's screens use. */
export function installSharedScreenGlobals(): void {
  const target = globalThis as { WebSocket?: unknown; structuredClone?: unknown };
  target.WebSocket ??= HostWebSocket;
  target.structuredClone ??= clonePlain;
  (AbortSignal as { timeout?: typeof timeoutSignal }).timeout ??= timeoutSignal;
}
