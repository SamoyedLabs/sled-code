// oxlint-disable effecttsgo/node-builtin-import -- Regression coverage for the imperative child-process and private pipe boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodeStream from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as Electron from "electron";
import { bindDesktopFiles } from "@t3tools/client-runtime/remote-desktop/files";
import type { RemoteDesktopNativeEvent } from "@t3tools/contracts/remoteDesktop";

const { getDisplays, getSources } = vi.hoisted(() => ({
  getDisplays: vi.fn<() => Array<{ id: number; bounds: Electron.Rectangle }>>(),
  getSources: vi.fn<() => Promise<Array<{ display_id: string }>>>(),
}));

vi.mock("node:fs", async () => ({
  ...(await vi.importActual<typeof import("node:fs")>("node:fs")),
  existsSync: () => true,
}));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    app: Object.assign(new EventEmitter(), {
      isPackaged: false,
      getAppPath: () => "/fixture",
      commandLine: { getSwitchValue: () => "/fixture" },
    }),
    Menu: { getApplicationMenu: () => null },
    screen: {
      getAllDisplays: getDisplays,
      getPrimaryDisplay: () => ({ id: 1 }),
      screenToDipRect: (_window: unknown, rect: Electron.Rectangle) => rect,
    },
    desktopCapturer: { getSources },
    dialog: { showErrorBox: vi.fn(), showMessageBox: vi.fn() },
    utilityProcess: {
      fork: vi.fn(() => Object.assign(new EventEmitter(), { postMessage: vi.fn(), kill: vi.fn() })),
    },
    session: {
      fromPartition: () => ({
        protocol: { handle: vi.fn(), unhandle: vi.fn() },
        setDisplayMediaRequestHandler: vi.fn(),
      }),
    },
    BrowserWindow: vi.fn(function () {
      return Object.assign(new EventEmitter(), {
        isDestroyed: () => false,
        destroy: vi.fn(),
        loadURL: () => Promise.resolve(),
        webContents: Object.assign(new EventEmitter(), {
          setWindowOpenHandler: vi.fn(),
          send: vi.fn(),
          ipc: Object.assign(new EventEmitter(), { handle: vi.fn() }),
        }),
      });
    }),
  };
});
vi.mock("node:child_process", async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  return {
    spawn: vi.fn(() => {
      const input = new PassThrough(),
        output = new PassThrough(),
        errors = new PassThrough(),
        events = new PassThrough();
      return Object.assign(new EventEmitter(), {
        stdin: input,
        stdout: output,
        stderr: errors,
        stdio: [input, output, errors, events],
        kill: vi.fn(),
      });
    }),
  };
});

import {
  observeRemoteDesktopNative,
  remoteDesktopMenu,
  changeRemoteDesktopSettings,
  sendRemoteDesktopNative,
} from "./RemoteDesktopHost.ts";
import { EngineFilesChannel } from "./WindowsEngine.ts";
import {
  clipboardLine,
  displayScale,
  displaySize,
  inputLine,
  resolveWindowsSource,
  WindowsStreamHost,
} from "./WindowsStreamHost.ts";

it("scales the virtual display like the viewer's screen, but leaves room for windows", () => {
  expect(displayScale({ width: 2622, height: 1206, scale: 3 })).toBe(200);
  expect(displayScale({ width: 2752, height: 2064 })).toBe(200);
  expect(displayScale({ width: 3456, height: 2234, scale: 2 })).toBe(200);
  expect(displayScale({ width: 1920, height: 1080, scale: 1 })).toBe(100);
  expect(displayScale({ width: 640, height: 480, scale: 0.5 })).toBe(100);
});

it("keeps the virtual display within what hardware can encode", () => {
  for (const [width, height] of [
    [2622, 1206],
    [1206, 2622],
    [2752, 2064],
    [2064, 2752],
    [3840, 2160],
  ] as const)
    expect(displaySize({ width, height })).toEqual({ width, height });
  expect(displaySize({ width: 3456, height: 2234 })).toEqual({ width: 3340, height: 2160 });
  expect(displaySize({ width: 5120, height: 1440 })).toEqual({ width: 3840, height: 1080 });
});

it("waits for the virtual display and never uses pre-existing, ambiguous or replaced outputs", async () => {
  const bounds = { x: -1280, y: 0, width: 1280, height: 720 };
  const previous = { id: 1, bounds };
  const added = { id: 2, bounds };
  const existing = new Set([previous.id]);
  getDisplays.mockReturnValueOnce([]).mockReturnValue([added]);
  getSources.mockResolvedValueOnce([]).mockResolvedValue([{ display_id: "2" }]);
  const pending = resolveWindowsSource(bounds, existing, () => true);
  await vi.runAllTimersAsync();
  expect(await pending).toEqual({ display_id: "2" });
  // A monitor of the same size that is about to turn off is still listed at first.
  getDisplays.mockReturnValueOnce([previous]);
  const replacing = resolveWindowsSource(bounds, existing, () => true);
  await vi.runAllTimersAsync();
  expect(await replacing).toEqual({ display_id: "2" });
  getDisplays.mockReturnValue([previous]);
  const refused = resolveWindowsSource(bounds, existing, () => true);
  await vi.runAllTimersAsync();
  expect(await refused).toBeUndefined();
  getDisplays.mockReturnValue([added, { id: 3, bounds }]);
  expect(await resolveWindowsSource(bounds, existing, () => true)).toBeUndefined();
  expect(getSources).toHaveBeenCalledTimes(3);
  getDisplays.mockReturnValueOnce([added]).mockReturnValueOnce([previous]);
  expect(await resolveWindowsSource(bounds, existing, () => true)).toBeUndefined();
  expect(await resolveWindowsSource(bounds, undefined, () => true)).toBeUndefined();
  getDisplays.mockReturnValue([previous]);
  getSources.mockResolvedValue([{ display_id: "1" }]);
  expect(await resolveWindowsSource(bounds, undefined, () => true)).toEqual({ display_id: "1" });
});

it("only forwards bounded Windows input as a single helper command", () => {
  expect(inputLine("release")).toBe("release");
  expect(inputLine(JSON.stringify({ text: { _0: "é中😀\n\t\b" } }))).toBe(
    "text 00e94e2dd83dde00000a00090008",
  );
  expect(inputLine(JSON.stringify({ text: { _0: "x\nrelease" } }))).toBe(
    "text 0078000a00720065006c0065006100730065",
  );
  expect(inputLine(JSON.stringify({ key: { hidUsage: 224, down: true } }))).toBe("key 224 1");
  expect(inputLine(JSON.stringify({ scroll: { x: 1, y: 0, dx: -1, dy: 1 } }))).toBe(
    "scroll 65535 0 -2400 2400",
  );
  for (const invalid of [
    { text: { _0: "" } },
    { text: { _0: "😀".repeat(9) } },
    { text: { _0: "\ud800" } },
    { text: { _0: "\u001b" } },
    { text: { _0: 65 } },
    { key: { hidUsage: 256, down: true } },
    { key: { hidUsage: 4.5, down: true } },
    { pointer: { _0: "leftUp\nrelease", x: 0, y: 1 } },
    { pointer: { _0: "move", x: -0.01, y: 0 } },
    { scroll: { x: 0, y: 1, dx: 0, dy: 1.1 } },
    { scroll: { _0: "leftDown", x: 0, y: 0 } },
    { pointer: { x: 0, y: 0, dx: 1, dy: 1 } },
  ])
    expect(inputLine(JSON.stringify(invalid))).toBeUndefined();
});

function action(label: string) {
  if (label === "Enable" || label === "Disconnect and disable") {
    void changeRemoteDesktopSettings({ action: label === "Enable" ? "enable" : "disable" });
    return;
  }
  const entries = remoteDesktopMenu("darwin")[0]?.submenu;
  if (!Array.isArray(entries)) throw new Error("Missing remote menu");
  const click = entries.find((item) => item.label === label)?.click;
  if (!click) throw new Error("Missing menu action");
  Reflect.apply(click, undefined, []);
}
function currentChild() {
  const child = vi.mocked(NodeChildProcess.spawn).mock.results.at(-1)?.value;
  if (!child) throw new Error("Missing fixture child");
  return child;
}
function reportReady(child: NodeChildProcess.ChildProcess) {
  const pipe = child.stdio[3];
  if (!(pipe instanceof NodeStream.Writable)) throw new Error("Missing event pipe");
  pipe.write(
    `T3RD ${JSON.stringify({ type: "ready", nativeTransportReady: true, hostFingerprint: "A".repeat(43) })}\n`,
  );
}
function hostResult() {
  const received: RemoteDesktopNativeEvent[] = [];
  const unsubscribe = observeRemoteDesktopNative((event) => received.push(event));
  sendRemoteDesktopNative({
    requestId: "10000000-0000-4000-8000-000000000004",
    command: { type: "status" },
  });
  unsubscribe();
  const event = received.at(-1);
  if (event?.type !== "reply") throw new Error("Missing reply");
  return event.result;
}
function hostStatus() {
  const result = hostResult();
  if (result.type !== "status") throw new Error("Missing status reply");
  return result.status;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  action("Disconnect and disable");
  for (const result of vi.mocked(NodeChildProcess.spawn).mock.results) {
    result.value?.emit("close", 0);
    result.value?.emit("exit", 0);
  }
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("native helper event isolation", () => {
  it("only accepts protocol events from the private pipe, never Sill's stdout", () => {
    const entries = remoteDesktopMenu("darwin")[0]?.submenu;
    if (!Array.isArray(entries)) throw new Error("Missing remote menu");
    action("Enable");
    const child = vi.mocked(NodeChildProcess.spawn).mock.results[0]?.value;
    if (!child?.stdout) throw new Error("Missing fixture child");
    const privatePipe = child.stdio[3];
    if (
      !(privatePipe instanceof NodeStream.Writable) ||
      !(child.stdout instanceof NodeStream.Writable)
    ) {
      throw new Error("Missing fixture pipe");
    }
    expect(vi.mocked(NodeChildProcess.spawn).mock.calls[0]?.[2]).toMatchObject({
      stdio: ["pipe", "pipe", "pipe", "pipe"],
      env: { T3_REMOTE_EVENTS_FD: "3" },
    });
    const received: RemoteDesktopNativeEvent[] = [];
    const unsubscribe = observeRemoteDesktopNative((event) => received.push(event));
    const ready = JSON.stringify({
      type: "ready",
      nativeTransportReady: true,
      hostFingerprint: "A".repeat(43),
    });
    child.stdout.write(`T3RD ${ready}\n`);
    sendRemoteDesktopNative({
      requestId: "10000000-0000-4000-8000-000000000001",
      command: { type: "status" },
    });
    expect(received.at(-1)).toMatchObject({
      type: "reply",
      result: { type: "status", status: { enabled: false } },
    });
    privatePipe.write(`T3RD ${ready}\n`);
    sendRemoteDesktopNative({
      requestId: "10000000-0000-4000-8000-000000000002",
      command: { type: "status" },
    });
    expect(received.at(-1)).toMatchObject({
      type: "reply",
      result: { type: "status", status: { enabled: true } },
    });
    const closed = { type: "closed", sessionId: "10000000-0000-4000-8000-000000000003" };
    child.stdout.write(`T3RD ${JSON.stringify({ type: "native", event: closed })}\n`);
    expect(received.some((event) => event.type === "closed")).toBe(false);
    privatePipe.write(`T3RD ${JSON.stringify({ type: "native", event: closed })}\n`);
    expect(received.at(-1)).toEqual(closed);
    unsubscribe();
    child.emit("close", 0);
  });
  it("ignores readiness arriving after the user disables the host", async () => {
    action("Enable");
    const child = currentChild();
    action("Disconnect and disable");
    reportReady(child);
    expect(hostStatus().enabled).toBe(false);
    child.emit("close", 0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.mocked(NodeChildProcess.spawn)).toHaveBeenCalledTimes(1);
  });
  it("retries crashes with a bounded backoff and then requires an explicit enable", async () => {
    action("Enable");
    for (const delay of [250, 1000, 4000]) {
      currentChild().emit("close", 1);
      expect(hostResult()).toEqual({ type: "error", reason: "unavailable" });
      await vi.advanceTimersByTimeAsync(delay);
    }
    expect(vi.mocked(NodeChildProcess.spawn)).toHaveBeenCalledTimes(4);
    currentChild().emit("close", 1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(vi.mocked(NodeChildProcess.spawn)).toHaveBeenCalledTimes(4);
    expect(Electron.dialog.showErrorBox).toHaveBeenCalledTimes(1);
    expect(hostStatus().enabled).toBe(false);
    action("Enable");
    expect(vi.mocked(NodeChildProcess.spawn)).toHaveBeenCalledTimes(5);
  });
  it("cancels a queued restart when disabled and releases old session owners", async () => {
    action("Enable");
    reportReady(currentChild());
    const events: RemoteDesktopNativeEvent[] = [];
    const unsubscribe = observeRemoteDesktopNative((event) => events.push(event));
    currentChild().emit("close", 1);
    expect(events).toContainEqual({ type: "unavailable" });
    action("Disconnect and disable");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(vi.mocked(NodeChildProcess.spawn)).toHaveBeenCalledTimes(1);
    expect(Electron.dialog.showErrorBox).not.toHaveBeenCalled();
    unsubscribe();
  });
  it("waits for a stopping process to exit before re-enabling and ignores its late ready event", () => {
    action("Enable");
    const previous = currentChild();
    action("Disconnect and disable");
    action("Enable");
    reportReady(previous);
    expect(hostStatus().enabled).toBe(false);
    expect(vi.mocked(NodeChildProcess.spawn)).toHaveBeenCalledTimes(1);
    previous.emit("close", 0);
    expect(vi.mocked(NodeChildProcess.spawn)).toHaveBeenCalledTimes(2);
    reportReady(currentChild());
    expect(hostStatus().enabled).toBe(true);
  });
  it("terminates a helper that never becomes ready, including one ignoring termination", async () => {
    action("Enable");
    const child = currentChild();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    reportReady(child);
    expect(hostStatus().enabled).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    child.emit("close", null);
    await vi.advanceTimersByTimeAsync(250);
    expect(vi.mocked(NodeChildProcess.spawn)).toHaveBeenCalledTimes(2);
  });
});

it("shows the actual hosting state in a compact menu", () => {
  action("Enable");
  const entries = remoteDesktopMenu("darwin")[0]?.submenu;
  if (!Array.isArray(entries)) throw new Error("Missing menu");
  expect(entries.filter((entry) => entry.label).map((entry) => entry.label)).toEqual([
    "Remote Desktop Settings…",
    "Allow Remote Desktop",
    "Pair iPhone or iPad…",
  ]);
  expect(entries.find((entry) => entry.id === "remote-desktop-toggle")?.checked).toBe(true);
  action("Disconnect and disable");
  const stopped = remoteDesktopMenu("darwin")[0]?.submenu;
  if (!Array.isArray(stopped)) throw new Error("Missing menu");
  expect(stopped.find((entry) => entry.id === "remote-desktop-toggle")?.checked).toBe(false);
  expect(stopped.find((entry) => entry.id === "remote-desktop-pair")?.enabled).toBe(false);
});

it("isolates multiline clipboard data from Windows helper commands", () => {
  const prefix = "clip:abcd0123:";
  expect(clipboardLine(prefix + "get")).toBe(prefix + "get");
  expect(clipboardLine(prefix + "put:a\nrelease\n中")).toBe(
    prefix + "put:610a72656c656173650ae4b8ad",
  );
  expect(clipboardLine(prefix + "put:" + "é".repeat(4096))).toHaveLength(16402);
  for (const invalid of [
    "get\nrelease",
    "put:",
    "put:a\0b",
    "put:\ud800",
    "put:" + "é".repeat(4097),
  ]) {
    expect(clipboardLine(prefix + invalid)).toBeUndefined();
  }
  expect(clipboardLine("clip:1234567\n:get")).toBeUndefined();
  expect(inputLine(prefix + "get")).toBeUndefined();
});

it("prepares the display while the viewer connects and replaces a failed engine", async () => {
  vi.setSystemTime(0);
  getDisplays.mockReturnValue([{ id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 } }]);
  const sdp = (byte: string) =>
    "v=0\r\na=fingerprint:sha-256 " + Array(32).fill(byte).join(":") + "\r\n";
  const pin = "A".repeat(43);
  const events: RemoteDesktopNativeEvent[] = [];
  const ready = vi.fn();
  const host = new WindowsStreamHost(
    { helper: "sled-win.exe", preload: "p.cjs", engine: { entry: "e.cjs", library: "e.node" } },
    { remote: true, internet: true, "virtual-display": true },
    (event) => events.push(event),
    ready,
  );
  const engine = vi.mocked(Electron.utilityProcess.fork).mock.results[0]?.value;
  if (!engine) throw new Error("Missing engine");
  engine.emit("message", { type: "ready", pin });
  const sessionId = "10000000-0000-4000-8000-000000000001";
  const requestId = "10000000-0000-4000-8000-000000000002";
  const session = {
    sessionId,
    expiresAt: 30_000,
    hostFingerprint: pin,
    clientNonce: "10000000-0000-4000-8000-000000000003",
  };
  host.handle({
    requestId,
    command: {
      type: "start",
      transport: "rtp-v1",
      ...session,
      clientFingerprint: "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE",
      offer: sdp("01"),
      display: { width: 2622, height: 1206, refreshHz: 120 },
      displayId: "0".repeat(32),
    },
  });
  await vi.advanceTimersByTimeAsync(0);
  const child = currentChild();
  child.stdout?.emit("data", "0 0 2622 1206\n");
  await vi.advanceTimersByTimeAsync(0);
  expect(engine.postMessage).toHaveBeenLastCalledWith({
    type: "capture",
    sessionId,
    target: { x: 0, y: 0, width: 2622, height: 1206 },
  });
  expect(events).toEqual([]);
  engine.emit("message", { type: "answer", requestId, answer: sdp("00") });
  expect(events).toEqual([
    { type: "reply", requestId, result: { type: "answer", ...session, answer: sdp("00") } },
  ]);

  engine.emit("exit", 1);
  expect(events.at(-1)).toEqual({ type: "closed", sessionId });
  // The display waits for the viewer to come back, but no longer than the lease.
  expect(child.stdin?.writableEnded).toBe(false);
  expect(Electron.BrowserWindow).toHaveBeenCalledOnce();
  expect(Electron.utilityProcess.fork).toHaveBeenCalledOnce();
  expect(ready).not.toHaveBeenCalledWith(false);
  await vi.advanceTimersByTimeAsync(29_000);
  expect(child.stdin?.writableEnded).toBe(false);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(child.stdin?.writableEnded).toBe(true);
  host.close();
});

it("keeps a file from filling the queues of a slow network", async () => {
  // It carries 100 bytes per millisecond, and takes 100 ms there and back.
  let [free, longest, arrived] = [0, 0, 0];
  const channel = new EngineFilesChannel((data) => {
    if (typeof data === "string") return;
    const now = vi.getMockedSystemTime()?.getTime() ?? 0;
    const starts = Math.max(now, free);
    longest = Math.max(longest, starts - now);
    free = starts + data.byteLength / 100;
    const answer = () => {
      arrived += data.byteLength;
      channel.receive("more");
    };
    // oxlint-disable-next-line effecttsgo/global-timers -- The network runs on this test's fake clock.
    setTimeout(answer, free + 100 - now);
  });
  bindDesktopFiles(channel, new AbortController().signal, {
    accept: () => null,
    provide: async () => ({
      name: "a.bin",
      size: 1_000_000,
      read: async (_offset, length) => new ArrayBuffer(length),
    }),
  });
  channel.receive("get");
  await vi.advanceTimersByTimeAsync(0);
  channel.receive("ready");
  await vi.advanceTimersByTimeAsync(12_000);
  expect(arrived).toBe(1_000_000);
  expect(longest).toBeLessThan(300);
});

it("starts a new engine when one that worked is lost", () => {
  const events: RemoteDesktopNativeEvent[] = [];
  const requestId = "10000000-0000-4000-8000-000000000002";
  const host = new WindowsStreamHost(
    { helper: "sled-win.exe", preload: "p.cjs", engine: { entry: "e.cjs", library: "e.node" } },
    {},
    (event) => events.push(event),
    () => {},
  );
  const engine = vi.mocked(Electron.utilityProcess.fork).mock.results[0]?.value;
  host.handle({ requestId, command: { type: "status" } });
  expect(events).toEqual([]);
  engine?.emit("message", { type: "ready", pin: "A".repeat(43) });
  expect(events).toMatchObject([
    { type: "reply", result: { status: { rtpFingerprint: "A".repeat(43) } } },
  ]);
  vi.advanceTimersByTime(61_000);
  engine?.emit("exit", 3);
  host.handle({ requestId, command: { type: "status" } });
  vi.advanceTimersByTime(3_000);
  expect(events.at(-1)).toEqual({
    type: "reply",
    requestId,
    result: { type: "error", reason: "unavailable" },
  });
  expect(Electron.utilityProcess.fork).toHaveBeenCalledTimes(2);
  expect(Electron.BrowserWindow).not.toHaveBeenCalled();
  host.close();
});
