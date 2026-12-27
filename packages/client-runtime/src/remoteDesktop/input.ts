import { desktopTextUnits, validDesktopText } from "./text.ts";
import { hidUsageForCode } from "../device/hid.ts";

// The device panel shares hidUsageForCode but leaves these to the browser.
const desktopKeys: Readonly<Record<string, number>> = {
  CapsLock: 57,
  PrintScreen: 70,
  ScrollLock: 71,
  Insert: 73,
  Home: 74,
  PageUp: 75,
  End: 77,
  PageDown: 78,
  NumLock: 83,
  IntlBackslash: 100,
  ContextMenu: 101,
};
function usageFor(code: string) {
  const key = /^F([1-9]|1[0-2])$/.exec(code);
  return key ? 57 + Number(key[1]) : (desktopKeys[code] ?? hidUsageForCode(code));
}
const isMac = /^Mac/.test(globalThis.navigator?.platform ?? "");

const clamp = (value: number) => Math.min(1, Math.max(0, value));
function position(video: HTMLVideoElement, event: MouseEvent, drag: boolean) {
  const rect = video.getBoundingClientRect();
  if (!video.videoWidth || !video.videoHeight || !rect.width || !rect.height) return;
  const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight);
  const width = video.videoWidth * scale;
  const height = video.videoHeight * scale;
  const x = (event.clientX - rect.left - (rect.width - width) / 2) / width;
  const y = (event.clientY - rect.top - (rect.height - height) / 2) / height;
  if (!drag && (x < 0 || x > 1 || y < 0 || y > 1)) return;
  return { x: clamp(x), y: clamp(y), width, height };
}

export function bindDesktopInput(
  video: HTMLVideoElement,
  channel: RTCDataChannel,
  signal: AbortSignal,
  active: () => boolean,
) {
  const send = (payload: string) => {
    if (signal.aborted || channel.readyState !== "open") return false;
    if (channel.bufferedAmount > 64 * 1024) {
      channel.close();
      return false;
    }
    channel.send(payload);
    return true;
  };
  const pressed = new Set<number>();
  const release = () => {
    pressed.clear();
    send("release");
  };
  const pointer = (event: PointerEvent) => {
    if (!active() || !event.isPrimary) return;
    const down = event.type === "pointerdown";
    const moving = event.type === "pointermove";
    const captured = video.hasPointerCapture(event.pointerId);
    if (!moving && event.button > 2) return;
    if (!down && !moving && !captured) return;
    if (moving && channel.bufferedAmount > 4096) return;
    const point = position(video, event, captured);
    if (!point) return;
    if (down) {
      video.focus({ preventScroll: true });
      video.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    const button = ["left", "middle", "right"][event.button];
    const action = moving ? "move" : button + (down ? "Down" : "Up");
    send(JSON.stringify({ pointer: { _0: action, x: point.x, y: point.y } }));
  };
  const key = (event: KeyboardEvent) => {
    if (!active() || event.isComposing) return;
    // Escape leaves the viewer, except where the computer has a window or the whole screen to itself.
    if (
      event.code === "Escape" &&
      video.ownerDocument === globalThis.document &&
      !video.ownerDocument.fullscreenElement
    ) {
      video.blur();
      return;
    }
    const hidUsage = usageFor(event.code);
    if (hidUsage === null) return;
    event.preventDefault();
    event.stopPropagation();
    const down = event.type === "keydown";
    const modifiers =
      (Number(event.getModifierState("CapsLock")) << 16) |
      (Number(event.shiftKey) << 17) |
      (Number(event.ctrlKey) << 18) |
      (Number(event.altKey) << 19) |
      (Number(event.metaKey) << 20);
    const press = (hidUsage: number, down: boolean) =>
      send(JSON.stringify({ key: { hidUsage, down, modifiers } }));
    // A Mac reports Caps Lock as down when it turns on and up when it turns off.
    if (hidUsage === 57 && isMac) {
      press(hidUsage, true);
      press(hidUsage, false);
      return;
    }
    press(hidUsage, down);
    if (hidUsage >= 224) {
      // A Mac never reports the release of a key that was let go while Command was down.
      if (isMac && !down && event.key === "Meta") {
        for (const usage of pressed) press(usage, false);
        pressed.clear();
      }
    } else if (down) pressed.add(hidUsage);
    else pressed.delete(hidUsage);
  };
  video.addEventListener("pointerdown", pointer, { signal });
  video.addEventListener("pointermove", pointer, { signal });
  video.addEventListener("pointerup", pointer, { signal });
  video.addEventListener("pointercancel", release, { signal });
  video.addEventListener("blur", release, { signal });
  video.ownerDocument.defaultView?.addEventListener("blur", release, { signal });
  video.addEventListener("keydown", key, { signal });
  video.addEventListener("keyup", key, { signal });
  video.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
  video.addEventListener(
    "wheel",
    (event) => {
      if (!active()) return;
      const point = position(video, event, false);
      if (!point) return;
      event.preventDefault();
      const delta = (value: number, size: number) => {
        const unit = event.deltaMode === 2 ? size : event.deltaMode === 1 ? 16 : 1;
        return Math.max(-1, Math.min(1, (-value * unit) / size));
      };
      send(
        JSON.stringify({
          scroll: {
            x: point.x,
            y: point.y,
            dx: delta(event.deltaX, point.width),
            dy: delta(event.deltaY, point.height),
          },
        }),
      );
    },
    { signal, passive: false },
  );
  return (text: string) => {
    if (!active() || !validDesktopText(text) || channel.bufferedAmount > 4096) return false;
    const insert = (chunk: string) => send(JSON.stringify({ text: { _0: chunk } }));
    let chunk = "";
    for (const scalar of text) {
      if (chunk.length + scalar.length > desktopTextUnits) {
        if (!insert(chunk)) return false;
        chunk = "";
      }
      chunk += scalar;
    }
    return insert(chunk);
  };
}
