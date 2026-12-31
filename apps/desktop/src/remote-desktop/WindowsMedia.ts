import { BrowserWindow, type DesktopCapturerSource, type Rectangle, session } from "electron";
import type { RemoteDesktopNativeRequest } from "@t3tools/contracts/remoteDesktop";
import type { WindowsFileOperation } from "./WindowsFileChannel.ts";

/** In physical pixels. A window is named by its handle. */
export type WindowsCapture = Rectangle & { window?: string };

export interface WindowsMediaEvents {
  readonly ready: (pin: unknown) => void;
  readonly closed: () => void;
  readonly answer: (requestId: unknown, answer: unknown) => void;
  readonly ended: (sessionId: unknown, lost: boolean) => void;
  readonly input: (sessionId: unknown, data: unknown) => void;
  readonly file: (sessionId: unknown) => WindowsFileOperation;
  readonly source: (audio: boolean) => Promise<DesktopCapturerSource | undefined>;
}

/** What sends the picture and sound, and carries messages between the viewer and this app. */
export interface WindowsMedia {
  readonly control: (request: RemoteDesktopNativeRequest, audioEnabled: boolean) => void;
  readonly clipboard: (sessionId: string, data: string) => void;
  readonly stop: (sessionId: string) => void;
  readonly close: () => void;
  /** Says what to send. Media without this asks through `source` once the viewer has connected. */
  readonly capture?: (sessionId: string, target: WindowsCapture) => void;
}

/** Sends through a hidden, sandboxed Chromium page. Works on every PC, at up to 60 pictures a second. */
export function chromiumMedia(preload: string, events: WindowsMediaEvents): WindowsMedia {
  const isolated = session.fromPartition("sled-stream", { cache: false });
  const url = "https://sled-stream.invalid/";
  isolated.protocol.handle("https", (request) =>
    request.url === url
      ? new Response("<!doctype html><title>Sled Remote Desktop</title>", {
          headers: {
            "Content-Type": "text/html",
            "Content-Security-Policy": "default-src 'none'",
          },
        })
      : Response.error(),
  );
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      preload,
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      devTools: false,
    },
  });
  const contents = window.webContents;
  const close = () => {
    if (!window.isDestroyed()) window.destroy();
  };
  const send = (channel: string, ...values: unknown[]) => {
    if (!window.isDestroyed()) contents.send(channel, ...values);
  };
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (e) => e.preventDefault());
  contents.on("render-process-gone", close);
  window.once("closed", () => {
    isolated.setDisplayMediaRequestHandler(null);
    isolated.protocol.unhandle("https");
    events.closed();
  });
  isolated.setDisplayMediaRequestHandler((request, callback) => {
    if (
      !request.videoRequested ||
      request.frame !== contents.mainFrame ||
      request.frame.url !== url
    ) {
      callback({});
      return;
    }
    void events
      .source(request.audioRequested)
      .then((source) => {
        if (!source) callback({});
        else if (request.audioRequested) callback({ video: source, audio: "loopback" });
        else callback({ video: source });
      })
      .catch(() => callback({}));
  });
  contents.ipc.on("stream-ready", (_, pin: unknown) => events.ready(pin));
  contents.ipc.on("stream-failed", close);
  contents.ipc.on("stream-ended", (_, id: unknown, lost: unknown) =>
    events.ended(id, lost === true),
  );
  contents.ipc.on("stream-input", (_, id: unknown, data: unknown) => events.input(id, data));
  contents.ipc.handle("stream-file", (_, id: unknown, operation: string, a, b) =>
    events.file(id)(operation, a, b),
  );
  contents.ipc.on("stream-answer", (_, requestId: unknown, answer: unknown) =>
    events.answer(requestId, answer),
  );
  void window.loadURL(url).catch(close);
  return {
    control: (request, audioEnabled) => send("stream-control", { ...request, audioEnabled }),
    clipboard: (sessionId, data) => send("stream-clipboard", sessionId, data),
    stop: (sessionId) => send("stream-control", { command: { type: "stop", sessionId } }),
    close,
  };
}
