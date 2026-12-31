// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- The Electron host owns the native engine and lease outside an Effect runtime.
import { utilityProcess } from "electron";
import type {
  RemoteDesktopConnectivity,
  RemoteDesktopQuality,
} from "@t3tools/contracts/remoteDesktop";
import type { DesktopFilesChannel } from "@t3tools/client-runtime/remote-desktop/files";
import { bindWindowsFiles } from "./WindowsFileChannel.ts";
import type { WindowsCapture, WindowsMedia, WindowsMediaEvents } from "./WindowsMedia.ts";

type Channel = "input" | "files";
type Description = {
  requestId: string;
  sessionId: string;
  offer: string;
  connectivity?: RemoteDesktopConnectivity | undefined;
  /** The engine ends the session by itself if this app stops renewing it. */
  expiresInMs: number;
};
/** Sent to `desktop-stream-engine.ts`, which hosts the native engine in its own process. */
export type WindowsEngineCommand =
  | ({
      type: "start";
      quality: RemoteDesktopQuality;
      refreshHz: number;
      details: boolean;
      files: boolean;
      audio: boolean;
    } & Description)
  | ({ type: "restart" } & Description)
  | { type: "renew"; sessionId: string; expiresInMs: number }
  | { type: "capture"; sessionId: string; target: WindowsCapture }
  | { type: "send"; sessionId: string; channel: Channel; data: string | ArrayBuffer }
  | { type: "stop"; sessionId: string };
export type WindowsEngineEvent =
  /** `pin` is the host certificate's fingerprint, as in `desktopFingerprint`. */
  | { type: "ready"; pin: string }
  | { type: "answer"; requestId: string; answer: string }
  | { type: "message"; sessionId: string; channel: Channel; data: string | ArrayBuffer }
  | { type: "ended"; sessionId: string; lost: boolean };

/** The part of a data channel that `bindDesktopFiles` uses, over messages to the engine. */
export class EngineFilesChannel implements DesktopFilesChannel {
  private readonly events = new EventTarget();
  binaryType: BinaryType = "arraybuffer";
  readyState: RTCDataChannelState = "open";
  private readonly post: (data: string | ArrayBuffer) => void;
  constructor(post: EngineFilesChannel["post"]) {
    this.post = post;
  }
  addEventListener(
    ...[type, listener, options]: Parameters<DesktopFilesChannel["addEventListener"]>
  ) {
    this.events.addEventListener(type, listener as EventListener, options);
  }
  removeEventListener(...[type, listener]: Parameters<DesktopFilesChannel["removeEventListener"]>) {
    this.events.removeEventListener(type, listener as EventListener);
  }
  send(data: string | ArrayBuffer) {
    this.post(data);
  }
  receive(data: string | ArrayBuffer) {
    this.events.dispatchEvent(new MessageEvent("message", { data }));
  }
  close() {
    this.readyState = "closed";
    this.events.dispatchEvent(new Event("close"));
  }
}

/** Sends through the native engine, which keeps every picture on the graphics card. */
export function engineMedia(
  entry: string,
  library: string,
  events: WindowsMediaEvents,
): WindowsMedia {
  // Runs as this app's own executable, so Windows Firewall treats both alike.
  const child = utilityProcess.fork(entry, [library], {
    serviceName: "Sled Stream",
    stdio: "ignore",
  });
  let files: { sessionId: string; channel: EngineFilesChannel; end: AbortController } | undefined;
  let running = true;
  // A graphics driver can hang instead of failing.
  const starting = setTimeout(() => child.kill(), 10_000);
  const post = (command: WindowsEngineCommand) => {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- This port leads to a child process, not a window.
    if (running) child.postMessage(command);
  };
  const endFiles = (sessionId?: string) => {
    if (!files || (sessionId && files.sessionId !== sessionId)) return;
    const { channel, end } = files;
    files = undefined;
    channel.close();
    end.abort();
  };
  child.on("message", (event: WindowsEngineEvent) => {
    switch (event.type) {
      case "ready":
        clearTimeout(starting);
        return events.ready(event.pin);
      case "answer":
        return events.answer(event.requestId, event.answer);
      case "message":
        if (event.channel === "input") return events.input(event.sessionId, event.data);
        if (files?.sessionId === event.sessionId) files.channel.receive(event.data);
        return;
      case "ended":
        endFiles(event.sessionId);
        return events.ended(event.sessionId, event.lost);
    }
  });
  child.once("exit", () => {
    running = false;
    clearTimeout(starting);
    endFiles();
    events.closed();
  });
  return {
    control: ({ requestId, command: c }, audio) => {
      if (c.type === "status") return;
      const { sessionId } = c;
      if (c.type === "stop") return post({ type: "stop", sessionId });
      const expiresInMs = c.expiresAt - Date.now();
      if (c.type === "renew") return post({ type: "renew", sessionId, expiresInMs });
      const { offer, connectivity } = c;
      const description = { requestId, sessionId, offer, connectivity, expiresInMs };
      if (c.type === "restart") return post({ type: "restart", ...description });
      const quality = c.quality ?? "sharp";
      if (c.files) {
        endFiles();
        const channel = new EngineFilesChannel((data) =>
          post({ type: "send", sessionId, channel: "files", data }),
        );
        const end = new AbortController();
        files = { sessionId, channel, end };
        bindWindowsFiles(channel, end.signal, events.file(sessionId));
      }
      post({
        type: "start",
        ...description,
        quality,
        refreshHz: c.display?.refreshHz ?? 60,
        details: c.details === true && quality !== "saver",
        files: c.files === true,
        audio,
      });
    },
    capture: (sessionId, target) => post({ type: "capture", sessionId, target }),
    clipboard: (sessionId, data) => post({ type: "send", sessionId, channel: "input", data }),
    stop: (sessionId) => {
      endFiles(sessionId);
      post({ type: "stop", sessionId });
    },
    close: () => void child.kill(),
  };
}
