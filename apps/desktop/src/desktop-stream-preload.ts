// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- The isolated media renderer enforces its lease even when the main process is unresponsive.
import { ipcRenderer } from "electron";
import { createWindowsIdentity, WindowsPeer } from "./remote-desktop/WindowsPeer.ts";
import type { RemoteDesktopNativeRequest } from "@t3tools/contracts/remoteDesktop";

async function initialize() {
  const identity = await createWindowsIdentity();
  let active:
    | { peer: WindowsPeer; id: string; expiry: number; timer?: ReturnType<typeof setTimeout> }
    | undefined;
  function end(lost = false) {
    const previous = active;
    if (!previous) return;
    active = undefined;
    clearTimeout(previous.timer);
    previous.peer.close();
    ipcRenderer.send("stream-ended", previous.id, lost);
  }
  ipcRenderer.on("stream-clipboard", (_, id: string, data: string) => {
    if (active && active.id === id && active.expiry > Date.now()) active.peer.replyClipboard(data);
  });
  ipcRenderer.on(
    "stream-control",
    async (_, request: RemoteDesktopNativeRequest & { audioEnabled?: boolean }) => {
      const c = request.command;
      if (c.type === "status") return;
      if (c.type === "stop") {
        if (c.sessionId === active?.id) end();
        return;
      }
      try {
        if (c.type === "start") {
          if (active) return;
          const peer = new WindowsPeer(identity, c, {
            audioEnabled: request.audioEnabled === true,
            capture: (audio) =>
              navigator.mediaDevices.getDisplayMedia({
                video: {
                  // Asking for 60 delivers a few less. The encoder applies each quality's own limit.
                  frameRate: { ideal: 120, max: 120 },
                  // The default limit is the main display, which shrinks a taller virtual one.
                  width: { max: 7680 },
                  height: { max: 7680 },
                },
                audio,
              }),
            input: (data) => ipcRenderer.send("stream-input", c.sessionId, data),
            file: (operation, a, b) =>
              ipcRenderer.invoke("stream-file", c.sessionId, operation, a, b),
            failed: (lost) => {
              if (active?.id === c.sessionId) end(lost);
            },
          });
          active = { peer, id: c.sessionId, expiry: c.expiresAt };
        }
        if (!active || active.id !== c.sessionId) return;
        const now = Date.now();
        if (active.expiry <= now || c.expiresAt <= now || c.expiresAt > now + 31000) {
          end();
          return;
        }
        clearTimeout(active.timer);
        active.expiry = c.expiresAt;
        active.timer = setTimeout(() => end(), c.expiresAt - now);
        if (c.type !== "renew") {
          const answer = await active.peer.answer(c);
          if (active?.id === c.sessionId)
            ipcRenderer.send("stream-answer", request.requestId, answer);
        }
      } catch {
        if (active?.id === c.sessionId) end();
      }
    },
  );
  ipcRenderer.send("stream-ready", identity.pin);
}
void initialize().catch(() => ipcRenderer.send("stream-failed"));
