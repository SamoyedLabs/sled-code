// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-date -- The Electron host owns the native process and lease outside an Effect runtime.
import * as NodeBuffer from "node:buffer";
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import { app, desktopCapturer, powerMonitor, screen } from "electron";
import {
  RemoteDesktopFingerprint,
  RemoteDesktopNativeResult,
  type RemoteDesktopNativeEvent,
  type RemoteDesktopNativeRequest,
} from "@t3tools/contracts/remoteDesktop";
import * as Schema from "effect/Schema";
import { desktopFingerprint } from "@t3tools/client-runtime/remote-desktop/rtc";
import {
  desktopTextUnits,
  validDesktopText,
  validClipboardText,
} from "@t3tools/client-runtime/remote-desktop/text";
import { engineMedia } from "./WindowsEngine.ts";
import { WindowsFiles } from "./WindowsFiles.ts";
import {
  chromiumMedia,
  type WindowsCapture,
  type WindowsMedia,
  type WindowsMediaEvents,
} from "./WindowsMedia.ts";
import type { Offer } from "./WindowsPeer.ts";

const validPin = Schema.is(RemoteDesktopFingerprint);
const validReply = Schema.is(RemoteDesktopNativeResult);
type Active = {
  start: Extract<Offer, { type: "start" }>;
  pending?: { requestId: string; command: Offer } | undefined;
  timer?: ReturnType<typeof setTimeout>;
  expiresAt: number;
  lastClipboard?: number;
  clipboardPrefix?: string | undefined;
  files?: WindowsFiles | undefined;
  copied?: ((path: string | undefined) => void) | undefined;
  child?: Child;
};
type Child = NodeChildProcess.ChildProcessWithoutNullStreams;
/** While this exists, the virtual display is the PC's only display and its monitors are off. */
type Unified = {
  child: Child;
  existing: ReadonlySet<number>;
  /** The monitors and windows as they were, in the helper's own format. */
  desktop?: string;
  timer?: ReturnType<typeof setTimeout>;
};
type Target = {
  capture: WindowsCapture;
  existing: ReadonlySet<number> | undefined;
  monitor: number | undefined;
};
// Long enough for another device to take over, or for a viewer to try again.
const handoverMs = 3000;
const startingMs = 3000;
const coordinate = (x: number) => Math.round(x * 65535);
const validPoint = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 1;

/** The main display as it is now, small enough for the pipe to the server. */
async function mainDisplayPicture() {
  if (powerMonitor.getSystemIdleState(1) === "locked") return undefined;
  const displays = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: 1600, height: 1600 },
  });
  const main = String(screen.getPrimaryDisplay().id);
  const picture = (displays.find(({ display_id }) => display_id === main) ?? displays[0])
    ?.thumbnail;
  if (!picture || picture.isEmpty()) return undefined;
  return [60, 40, 20]
    .map((quality) => picture.toJPEG(quality).toString("base64"))
    .find(({ length }) => length <= 200_000);
}

export function clipboardLine(data: string) {
  if (data.length > 8210 || !/^clip:[a-f0-9]{8}:/.test(data)) return;
  const body = data.slice(14);
  if (body === "get") return data;
  if (!body.startsWith("put:") || !validClipboardText(body.slice(4))) return;
  return data.slice(0, 18) + NodeBuffer.Buffer.from(body.slice(4)).toString("hex");
}

export function inputLine(data: string) {
  if (data === "release") return data;
  if (data.length > 512) return;
  try {
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== "object" || Object.keys(value).length !== 1) return;
    if ("text" in value && value.text && typeof value.text === "object" && "_0" in value.text) {
      const text = value.text._0;
      if (typeof text !== "string" || text.length > desktopTextUnits || !validDesktopText(text))
        return;
      // Keep Return, Tab and Backspace inside one line on the helper's stdin.
      let line = "text ";
      for (let i = 0; i < text.length; i++)
        line += text.charCodeAt(i).toString(16).padStart(4, "0");
      return line;
    }
    if ("key" in value && value.key && typeof value.key === "object") {
      const k = value.key;
      if (
        "hidUsage" in k &&
        typeof k.hidUsage === "number" &&
        Number.isInteger(k.hidUsage) &&
        k.hidUsage >= 0 &&
        k.hidUsage < 256 &&
        "down" in k &&
        typeof k.down === "boolean"
      )
        return "key " + k.hidUsage + " " + Number(k.down);
      return;
    }
    if ("resize" in value && value.resize && typeof value.resize === "object") {
      const size = value.resize;
      const valid = (n: unknown): n is number =>
        typeof n === "number" && Number.isInteger(n) && n >= 200 && n <= 7680;
      if ("width" in size && "height" in size && valid(size.width) && valid(size.height))
        return "resize " + size.width + " " + size.height;
      return;
    }
    const p = "pointer" in value ? value.pointer : "scroll" in value ? value.scroll : null;
    if (
      !p ||
      typeof p !== "object" ||
      !("x" in p && "y" in p && validPoint(p.x) && validPoint(p.y))
    )
      return;
    const point = coordinate(p.x) + " " + coordinate(p.y);
    if (
      "pointer" in value &&
      "_0" in p &&
      typeof p._0 === "string" &&
      ["move", "leftDown", "leftUp", "rightDown", "rightUp", "middleDown", "middleUp"].includes(
        p._0,
      )
    )
      return p._0 + " " + point + " 0 0";
    if (
      "scroll" in value &&
      "dx" in p &&
      "dy" in p &&
      typeof p.dx === "number" &&
      typeof p.dy === "number" &&
      Math.abs(p.dx) <= 1 &&
      Math.abs(p.dy) <= 1
    )
      return "scroll " + point + " " + Math.round(p.dx * 2400) + " " + Math.round(p.dy * 2400);
  } catch {
    return;
  }
}

/**
 * The virtual display's size. Hardware H.264 encoders take up to 3840x2160, either way up, and
 * shrinking a larger picture for them adds more than 100 ms to every frame.
 */
export function displaySize({ width, height }: { width: number; height: number }) {
  const fit = Math.min(1, 3840 / Math.max(width, height), 2160 / Math.min(width, height));
  const even = (side: number) => (fit < 1 ? Math.floor((side * fit) / 2) * 2 : side);
  return { width: even(width), height: even(height) };
}

/** Windows scale for the virtual display: the viewer's own, but never too large to fit windows. */
export function displayScale(display: { width: number; height: number; scale?: number }) {
  const shortSide = Math.min(display.width, display.height);
  return Math.max(100, Math.floor(Math.min(display.scale ?? 2, shortSide / 600) * 100));
}

// The driver can report an active target before Chromium has enumerated it.
// In virtual mode a pre-existing display is never an acceptable match.
export async function resolveWindowsSource(
  pixels: Electron.Rectangle,
  existing: ReadonlySet<number> | undefined,
  current: () => boolean,
  selected?: number,
) {
  const displays = () => {
    const rect = screen.screenToDipRect(null, pixels);
    return screen
      .getAllDisplays()
      .filter(
        ({ bounds: b, id }) =>
          !existing?.has(id) &&
          Math.abs(b.x - rect.x) <= 1 &&
          Math.abs(b.y - rect.y) <= 1 &&
          Math.abs(b.width - rect.width) <= 1 &&
          Math.abs(b.height - rect.height) <= 1,
      );
  };
  for (const delay of [0, 50, 100, 200, 400, 800]) {
    if (delay) await new Promise<void>((resolve) => setTimeout(resolve, delay));
    if (!current()) return;
    const matches = displays();
    if (matches.length > 1) return;
    const match = matches[0];
    if (!match) continue;
    if (!existing && match.id !== (selected ?? screen.getPrimaryDisplay().id)) return;
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 0, height: 0 },
    });
    if (!current()) return;
    const check = displays();
    if (
      check.length !== 1 ||
      check[0]?.id !== match.id ||
      (!existing && (selected ?? screen.getPrimaryDisplay().id) !== match.id)
    )
      return;
    const found = sources.filter((source) => source.display_id === String(match.id));
    if (found.length > 1) return;
    if (found[0]) return found[0];
  }
  return;
}

export interface WindowsStreamFiles {
  /** The helper that owns input, the clipboard and the virtual display. */
  readonly helper: string;
  readonly preload: string;
  /** Missing where this build has no native engine for the PC. */
  readonly engine?: { readonly entry: string; readonly library: string };
}

export class WindowsStreamHost {
  private media: WindowsMedia | undefined;
  private active: Active | undefined;
  private unified: Unified | undefined;
  private restored: Promise<void> = Promise.resolve();
  private bounds: ((line: string | undefined) => void) | undefined;
  private pin: string | undefined;
  private closed = false;
  private readonly held = new Map<RemoteDesktopNativeRequest, ReturnType<typeof setTimeout>>();
  private readonly files: WindowsStreamFiles;
  private readonly settings: Record<string, boolean>;
  private readonly emit: (event: RemoteDesktopNativeEvent) => void;
  private readonly ready: (value: boolean) => void;
  constructor(
    files: WindowsStreamFiles,
    settings: Record<string, boolean>,
    emit: WindowsStreamHost["emit"],
    ready: (value: boolean) => void,
  ) {
    this.files = files;
    this.settings = settings;
    this.emit = emit;
    this.ready = ready;
    this.useEngine();
  }

  private useEngine() {
    const { engine } = this.files;
    if (!engine) return this.useChromium();
    this.run(
      (events) => engineMedia(engine.entry, engine.library, events),
      // One that had worked for a while probably lost its graphics driver, and a new one will do.
      (ranMs) => (ranMs > 60_000 ? this.useEngine() : this.useChromium()),
    );
  }

  private useChromium() {
    this.run((events) => chromiumMedia(this.files.preload, events));
  }

  private run(
    start: (events: WindowsMediaEvents) => WindowsMedia,
    replace?: (ranMs: number) => void,
  ) {
    let readyAt = Number.POSITIVE_INFINITY;
    this.media = start({
      ready: (pin) => {
        if (!validPin(pin) || this.pin) return;
        this.pin = pin;
        readyAt = Date.now();
        this.ready(true);
        for (const [request, timer] of this.held) {
          clearTimeout(timer);
          this.held.delete(request);
          this.handle(request);
        }
      },
      closed: () => {
        // The viewer comes back to whatever replaces this, and then needs no second change of displays.
        this.end(this.active && !this.closed ? this.active.expiresAt - Date.now() : 0);
        this.media = undefined;
        this.pin = undefined;
        // The engine stops at once on a PC whose graphics card it cannot use.
        if (replace && !this.closed) replace(Date.now() - readyAt);
        else this.ready(false);
      },
      ended: (id, lost) => {
        const active = this.active;
        // A viewer that lost its connection may come back while its lease lasts.
        if (active && active.start.sessionId === id)
          this.end(lost ? active.expiresAt - Date.now() : handoverMs);
      },
      source: async (audio) => {
        const active = this.active;
        if (!active || active.child || active.expiresAt <= Date.now()) return;
        if (audio && !this.audioFor(active)) return;
        const target = await this.prepare(active);
        const source = target && (await this.chromiumSource(active, target));
        return this.active === active && active.expiresAt > Date.now() ? source : undefined;
      },
      input: (id, data) => this.input(id, data),
      file: (id) => async (operation, a, b) => {
        const active = this.active;
        if (!active?.child || active.start.sessionId !== id || active.expiresAt <= Date.now())
          throw new DOMException("The stream ended");
        if (!this.settings.files) {
          if (operation === "accept") return false;
          if (operation === "provide") return null;
          throw new DOMException("File transfer is off");
        }
        active.files ??= new WindowsFiles(app.getPath("downloads"), () => this.copiedFile(active));
        return active.files.handle(operation, a, b);
      },
      answer: (requestId, answer) => this.answer(requestId, answer),
    });
  }

  private audioFor(active: Active) {
    return this.settings.audio === true && !active.start.source?.startsWith("window:");
  }

  private input(id: unknown, data: unknown) {
    const active = this.active;
    if (
      !active?.child ||
      active.start.sessionId !== id ||
      active.expiresAt <= Date.now() ||
      typeof data !== "string"
    )
      return;
    let line: string | undefined;
    if (data.startsWith("clip:")) {
      line = clipboardLine(data);
      if (!line) return;
      const prefix = line.slice(0, 14);
      const now = Date.now();
      if (
        !this.settings.clipboard ||
        active.clipboardPrefix ||
        now - (active.lastClipboard ?? 0) < 250
      ) {
        this.media?.clipboard(active.start.sessionId, prefix + "denied");
        return;
      }
      active.lastClipboard = now;
      active.clipboardPrefix = prefix;
    } else line = inputLine(data);
    if (!line) return;
    const input = active.child.stdin;
    if (!input.writable || input.writableLength > 65536) {
      this.end();
      return;
    }
    input.write(line + "\n");
  }

  private answer(requestId: unknown, answer: unknown) {
    const active = this.active;
    if (!active?.pending || requestId !== active.pending.requestId) return;
    const { requestId: id, command: c } = active.pending;
    const result = {
      type: "answer" as const,
      sessionId: c.sessionId,
      expiresAt: c.expiresAt,
      hostFingerprint: c.hostFingerprint,
      clientNonce: c.clientNonce,
      answer,
    };
    if (
      !validReply(result) ||
      typeof answer !== "string" ||
      desktopFingerprint(answer) !== this.pin ||
      active.expiresAt <= Date.now()
    ) {
      this.end();
      return;
    }
    active.pending = undefined;
    this.reply(id, result);
  }

  private async listSources() {
    const [entries, owners] = await Promise.all([
      desktopCapturer.getSources({
        types: ["window", "screen"],
        thumbnailSize: { width: 0, height: 0 },
      }),
      new Promise<Map<string, string>>((resolve, reject) => {
        NodeChildProcess.execFile(
          this.files.helper,
          ["windows"],
          { windowsHide: true, timeout: 3000 },
          (error, stdout) => {
            if (error) {
              reject(error);
              return;
            }
            const map = new Map<string, string>();
            for (const row of stdout.split(/\r?\n/)) {
              const [id, pid] = row.split(" ");
              if (id && pid) map.set(id, pid);
            }
            resolve(map);
          },
        );
      }),
    ]);
    const existing = this.unified?.existing;
    const sources = this.settings["virtual-display"] ? [{ id: "virtual", label: "Sled" }] : [];
    for (const entry of entries) {
      const label = Array.from(entry.name.trim()).slice(0, 96).join("");
      if (!label) continue;
      if (entry.id.startsWith("screen:") && /^-?\d{1,10}$/.test(entry.display_id)) {
        if (!existing || existing.has(Number(entry.display_id)))
          sources.push({ id: "monitor:" + entry.display_id, label });
      } else {
        const hwnd = /^window:(\d+):\d+$/.exec(entry.id)?.[1];
        const pid = hwnd && owners.get(hwnd);
        if (pid) sources.push({ id: "window:" + hwnd + ":" + pid, label });
      }
    }
    return sources.slice(0, 96);
  }

  private wantsVirtual({ source }: Active["start"]) {
    return !!this.settings["virtual-display"] && (!source || source === "virtual");
  }

  private spawn(args: string[]) {
    const child = NodeChildProcess.spawn(this.files.helper, args, {
      windowsHide: true,
      stdio: "pipe",
    });
    const failed = () => {
      if (this.unified?.child === child) this.separate();
      if (this.active?.child === child) this.end();
    };
    child.once("error", failed);
    child.once("exit", failed);
    child.stdin.on("error", failed);
    child.stderr.resume();
    NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
      if (line.startsWith("desktop:") && this.unified?.child === child) {
        this.unified.desktop = line.slice(8);
        return;
      }
      if (line === "ended") failed();
      const active = this.active;
      if (!active || active.child !== child) return;
      if (/^-?\d+ -?\d+ \d+ \d+$/.test(line)) this.bounds?.(line);
      else this.helperLine(active, line);
    });
    return child;
  }

  private helperLine(active: Active, line: string) {
    if (line.startsWith("file:")) {
      const path = NodeBuffer.Buffer.from(line.slice(5), "hex").toString("utf8");
      active.copied?.(path || undefined);
      return;
    }
    const prefix = active.clipboardPrefix;
    if (
      !prefix ||
      !this.settings.clipboard ||
      active.expiresAt <= Date.now() ||
      !line.startsWith(prefix)
    )
      return;
    active.clipboardPrefix = undefined;
    const body = line.slice(14);
    let response = body === "ok" ? "ok" : "denied";
    if (body.startsWith("data:") && body.length <= 16389) {
      const decoded = NodeBuffer.Buffer.from(body.slice(5), "hex").toString("utf8");
      if (validClipboardText(decoded)) response = "data:" + decoded;
    }
    this.media?.clipboard(active.start.sessionId, prefix + response);
  }

  private unify(displayId: string, size: string[]) {
    const existing = new Set(screen.getAllDisplays().map((display) => display.id));
    const child = this.spawn([displayId, ...size]);
    const unified: Unified = { child, existing };
    this.unified = unified;
    this.restored = new Promise<void>((resolve) => {
      child.once("error", () => resolve());
      // The helper's guardian holds its output open until it has restored everything.
      child.once("close", (code) => {
        if (code === 0) return resolve();
        // Something may have ended the guardian too.
        const recovery = NodeChildProcess.execFile(
          this.files.helper,
          ["recover", displayId],
          { windowsHide: true },
          () => resolve(),
        );
        recovery.stdin?.on("error", () => {});
        recovery.stdin?.end(unified.desktop ?? "");
      });
    });
    return unified;
  }

  /** Turns the monitors back on. */
  private separate(delay = 0) {
    const unified = this.unified;
    if (!unified) return;
    clearTimeout(unified.timer);
    if (delay > 0) {
      if (unified.child.stdin.writable) unified.child.stdin.write("release\n");
      unified.timer = setTimeout(() => this.separate(), delay);
      return;
    }
    this.unified = undefined;
    unified.child.stdin.end();
  }

  /** Starts the helper and says what it is about to control. */
  private async prepare(active: Active): Promise<Target | undefined> {
    const { display, displayId, source } = active.start;
    const virtual = this.wantsVirtual(active.start);
    if (virtual ? !display || !displayId : source === "virtual") return;
    // The PC's own windows and monitors are only right once an earlier session is fully restored.
    if (!this.unified) await this.restored;
    if (this.active !== active) return;
    const windowId = source?.startsWith("window:") ? source.split(":") : undefined;
    const monitor = screen.getAllDisplays().find((d) => source === "monitor:" + d.id);
    if (source && !virtual && !windowId && !monitor) return;
    const rect = monitor ? screen.dipToScreenRect(null, monitor.bounds) : undefined;
    const announced = new Promise<string | undefined>((resolve) => {
      this.bounds = resolve;
    });
    let existing: ReadonlySet<number> | undefined;
    if (virtual && display && displayId) {
      const { width, height } = displaySize(display);
      const size = [width, height, display.refreshHz * 1000, displayScale(display)];
      const kept = this.unified;
      const unified = kept ?? this.unify(displayId, size.map(String));
      active.child = unified.child;
      existing = unified.existing;
      if (kept) unified.child.stdin.write("display " + size.join(" ") + "\n");
    } else
      active.child = this.spawn(
        windowId ??
          (rect
            ? [
                "display",
                String(Math.floor(rect.x + rect.width / 2)),
                String(Math.floor(rect.y + rect.height / 2)),
              ]
            : ["primary"]),
      );
    const first = await announced;
    if (!first || this.active !== active) return;
    this.resetClipboard();
    const [x = 0, y = 0, width = 0, height = 0] = first.split(" ").map(Number);
    return {
      capture: { x, y, width, height, ...(windowId?.[1] ? { window: windowId[1] } : {}) },
      existing,
      monitor: monitor?.id,
    };
  }

  private async chromiumSource(active: Active, { capture, existing, monitor }: Target) {
    if (capture.window) {
      const windows = await desktopCapturer.getSources({
        types: ["window"],
        thumbnailSize: { width: 0, height: 0 },
      });
      return windows.find((w) => w.id.startsWith("window:" + capture.window + ":"));
    }
    return resolveWindowsSource(
      capture,
      existing,
      () => this.active === active && active.expiresAt > Date.now(),
      monitor,
    );
  }

  private copiedFile(active: Active) {
    const input = active.child?.stdin;
    if (active.copied || !input?.writable) return Promise.resolve(undefined);
    return new Promise<string | undefined>((resolve) => {
      const timer = setTimeout(() => active.copied?.(undefined), 3000);
      active.copied = (path) => {
        clearTimeout(timer);
        active.copied = undefined;
        resolve(path);
      };
      input.write("clipfile\n");
    });
  }
  // Turning file transfer on or off never exposes a file copied before the change.
  resetFiles() {
    const active = this.active;
    if (!active) return;
    void active.files?.close();
    active.files = undefined;
    if (active.child?.stdin.writable) active.child.stdin.write("clipreset\n");
  }
  resetClipboard() {
    const active = this.active;
    if (!active) return;
    active.clipboardPrefix = undefined;
    if ((this.settings.clipboard || this.settings.files) && active.child?.stdin.writable)
      active.child.stdin.write("clipreset\n");
  }

  private reply(requestId: string, result: RemoteDesktopNativeResult) {
    this.emit({ type: "reply", requestId, result });
  }
  get sharesAudio() {
    return this.settings.audio && this.active && /^m=audio /m.test(this.active.start.offer);
  }
  get inUse() {
    return this.active !== undefined;
  }
  /** `keepMs` keeps the PC's monitors off for that long, in case a viewer comes back. */
  end(keepMs = 0) {
    const active = this.active;
    if (!active) {
      if (!keepMs) this.separate();
      return;
    }
    const shared = active.child === this.unified?.child;
    this.active = undefined;
    // Chromium refuses further captures until this one is answered.
    this.bounds?.(undefined);
    this.bounds = undefined;
    clearTimeout(active.timer);
    active.copied?.(undefined);
    void active.files?.close();
    this.separate(keepMs);
    if (!shared) active.child?.stdin.end();
    const sessionId = active.start.sessionId;
    this.media?.stop(sessionId);
    if (active.pending)
      this.reply(active.pending.requestId, { type: "error", reason: "transport" });
    this.emit({ type: "closed", sessionId });
  }
  close() {
    this.closed = true;
    for (const [{ requestId }, timer] of this.held) {
      clearTimeout(timer);
      this.reply(requestId, { type: "error", reason: "unavailable" });
    }
    this.held.clear();
    this.end();
    this.media?.close();
  }
  handle(request: RemoteDesktopNativeRequest) {
    const { requestId, command: c } = request;
    const reply = (result: RemoteDesktopNativeResult) => this.reply(requestId, result);
    if (c.type === "stop") {
      if (c.sessionId === this.active?.start.sessionId) this.end(handoverMs);
      return reply({ type: "stopped", sessionId: c.sessionId });
    }
    const pin = this.pin;
    if (!pin) {
      // A refusal costs a returning viewer one of its few tries, and an engine starts in a moment.
      if (this.closed || this.held.size >= 32)
        return reply({ type: "error", reason: "unavailable" });
      const timer = setTimeout(() => {
        this.held.delete(request);
        reply({ type: "error", reason: "unavailable" });
      }, startingMs);
      this.held.set(request, timer);
      return;
    }
    if (c.type === "status") {
      const status = {
        available: true,
        enabled: true,
        remoteEnabled: !!this.settings.remote,
        internetEnabled: !!this.settings.internet,
        hostFingerprint: null,
        rtpFingerprint: pin,
      };
      if (
        !(c.includeSources || c.includePicture) ||
        !status.remoteEnabled ||
        !status.internetEnabled
      )
        return reply({ type: "status", status });
      void Promise.all([
        c.includeSources ? this.listSources() : undefined,
        c.includePicture ? mainDisplayPicture() : undefined,
      ])
        .then(([sources, picture]) => {
          if (!this.settings.remote || !this.settings.internet || !this.pin)
            return reply({ type: "error", reason: "disabled" });
          reply({
            type: "status",
            status: { ...status, ...(sources && { sources }), ...(picture && { picture }) },
          });
        })
        .catch(() => reply({ type: "error", reason: "transport" }));
      return;
    }
    if (!this.settings.remote || !this.settings.internet)
      return reply({ type: "error", reason: "disabled" });
    const now = Date.now();
    if (
      c.expiresAt <= now ||
      c.expiresAt > now + 31000 ||
      (this.active && this.active.expiresAt <= now)
    ) {
      if (this.active?.start.sessionId === c.sessionId) this.end();
      return reply({ type: "error", reason: "expired" });
    }
    if (c.type === "start") {
      if (this.active) return reply({ type: "error", reason: "limit" });
      if (
        c.transport !== "rtp-v1" ||
        c.hostFingerprint !== this.pin ||
        desktopFingerprint(c.offer) !== c.clientFingerprint
      )
        return reply({ type: "error", reason: "identity_mismatch" });
      this.active = { start: c, expiresAt: c.expiresAt };
      if (this.wantsVirtual(c)) clearTimeout(this.unified?.timer);
      else this.separate();
    }
    const active = this.active;
    if (!active || active.start.sessionId !== c.sessionId)
      return reply({ type: "error", reason: "not_found" });
    if (c.type !== "renew") {
      if (active.pending) return reply({ type: "error", reason: "limit" });
      if (
        c.clientNonce !== active.start.clientNonce ||
        c.hostFingerprint !== this.pin ||
        desktopFingerprint(c.offer) !== active.start.clientFingerprint
      )
        return reply({ type: "error", reason: "identity_mismatch" });
      active.pending = { requestId, command: c };
    }
    clearTimeout(active.timer);
    active.expiresAt = c.expiresAt;
    active.timer = setTimeout(() => this.end(), c.expiresAt - now);
    this.media?.control({ requestId, command: c }, this.audioFor(active));
    if (c.type === "start" && this.media?.capture)
      void this.prepare(active)
        .then((target) => {
          if (this.active !== active) return;
          if (target) this.media?.capture?.(c.sessionId, target.capture);
          else this.end();
        })
        .catch(() => {
          if (this.active === active) this.end();
        });
    if (c.type === "renew")
      reply({ type: "renewed", sessionId: c.sessionId, expiresAt: c.expiresAt });
  }
}
