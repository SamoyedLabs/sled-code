import { validClipboardText } from "./text.ts";

export function bindClipboard(
  channel: RTCDataChannel,
  signal: AbortSignal,
  connected: () => boolean,
  board: Pick<Clipboard, "readText" | "writeText"> | undefined,
) {
  let pending: { prefix: string; finish: (result?: string) => void } | undefined;
  let busy = false;
  const available = () => !signal.aborted && connected() && channel.readyState === "open";
  const cancel = () => pending?.finish();
  signal.addEventListener("abort", cancel, { once: true });
  channel.addEventListener("close", cancel, { signal });
  channel.addEventListener(
    "message",
    ({ data }) => {
      if (
        !pending ||
        typeof data !== "string" ||
        data.length > 8211 ||
        !data.startsWith(pending.prefix)
      )
        return;
      pending.finish(data.slice(pending.prefix.length));
    },
    { signal },
  );

  const exchange = async (direction: "send" | "receive") => {
    if (!board || busy || !available()) return false;
    busy = true;
    try {
      let body = "get";
      if (direction === "send") {
        const text = await board.readText();
        if (!validClipboardText(text)) return false;
        body = "put:" + text;
      }
      if (!available() || channel.bufferedAmount >= 65536) return false;
      // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Match this user gesture to one response on the current peer.
      const prefix = "clip:" + crypto.randomUUID().slice(0, 8) + ":";
      const result = await new Promise<string | undefined>((resolve) => {
        const timer = window.setTimeout(cancel, 5000);
        pending = {
          prefix,
          finish(value) {
            window.clearTimeout(timer);
            pending = undefined;
            resolve(value);
          },
        };
        channel.send(prefix + body);
      });
      if (!available()) return false;
      if (direction === "send") return result === "ok";
      if (!result?.startsWith("data:")) return false;
      const text = result.slice(5);
      if (!validClipboardText(text)) return false;
      await board.writeText(text);
      return true;
    } catch {
      cancel();
      return false;
    } finally {
      busy = false;
    }
  };
  return { exchange, cancel };
}
