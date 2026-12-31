import {
  RemoteDesktopError,
  type RemoteDesktopConnectivity,
  type RemoteDesktopSource,
} from "@t3tools/contracts/remoteDesktop";
import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { appleTransport } from "./apple.ts";
import {
  RemoteDesktopSession,
  type DesktopSessionDependencies,
  type DesktopTransportState,
} from "./RemoteDesktopSession.ts";

const target = { environmentId: EnvironmentId.make("test-mac"), label: "Development Mac" };
const hostFingerprint = "B".repeat(43);
const offer = {
  clientNonce: "10000000-0000-4000-8000-000000000001",
  clientFingerprint: "A".repeat(43),
  hostFingerprint,
  offer: "v=0\r\n",
};
function setup(
  options: {
    holdStart?: boolean;
    closeNativeSession?: () => Promise<void>;
    changedHost?: boolean;
    apple?: "lostPin" | "disabled" | "wrongMode" | "rotate";
    wrongNonce?: "start" | "restart";
    failRetries?: boolean;
    takenOver?: boolean;
    deniedPermissions?: boolean;
    relayAvailable?: () => boolean;
    sources?: RemoteDesktopSource[];
    signalingReady?: () => boolean;
    retryStatusFailure?: () => unknown;
  } = {},
) {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const takeovers: Array<boolean | undefined> = [];
  const startedSources: Array<string | undefined> = [];
  const starts: string[] = [],
    stops: string[] = [];
  let restartCount = 0;
  const restartConfigurations: RemoteDesktopConnectivity[] = [];
  let renewFailure: unknown;
  const restartGate = Promise.withResolvers<void>();
  const startGate = Promise.withResolvers<void>();
  const accepted: string[] = [];
  const stoppedEnvironments: string[] = [];
  const startEntered = Promise.withResolvers<void>();
  let statusReads = 0;
  let holdRestart = false;
  const emitters: Array<(event: DesktopTransportState) => void> = [];
  const dependencies: DesktopSessionDependencies = {
    ...(options.apple ? { transport: (status) => appleTransport(status, true) } : {}),
    ...(options.signalingReady ? { signalingReady: options.signalingReady } : {}),
    createTransport: (emit, mode) => {
      emitters.push(emit);
      return {
        createOffer: async (pin, connectivity) => {
          expect(connectivity).toBeDefined();
          return {
            ...offer,
            hostFingerprint: pin,
            ...(mode && options.apple !== "wrongMode" ? { transport: mode } : {}),
          };
        },
        restart: async (configuration) => {
          restartConfigurations.push(configuration);
          return { sessionId: starts.at(-1)!, offer: offer.offer };
        },
        acceptAnswer: async (answer) => {
          accepted.push(answer.sessionId);
        },
        close: options.closeNativeSession ?? (async () => {}),
      };
    },
    rpc: {
      status: async (_, includeSources) => {
        statusReads++;
        if (statusReads > 1) {
          const error = options.retryStatusFailure?.();
          if (error) throw error;
        }
        if (options.failRetries && statusReads > 1)
          throw new RemoteDesktopError({ reason: "transport" });
        return {
          ...(options.deniedPermissions
            ? { permissions: { screenRecording: false, accessibility: true } }
            : {}),
          available: true,
          enabled: options.apple !== "disabled" || statusReads === 1,
          ...(options.apple && (options.apple !== "lostPin" || statusReads === 1)
            ? { rtpFingerprint: (options.changedHost && statusReads > 1 ? "E" : "D").repeat(43) }
            : {}),
          remoteEnabled: true,
          internetEnabled: true,
          ...(includeSources ? { sources: options.sources ?? [] } : {}),
          hostFingerprint:
            options.changedHost && statusReads > 1 ? "C".repeat(43) : hostFingerprint,
          ...(includeSources
            ? {}
            : {
                connectivity: {
                  iceServers: [],
                  expiresAt: 3_600_000,
                  relayOnly: false,
                  relayAvailable: options.relayAvailable?.() ?? true,
                },
              }),
        };
      },
      start: async (_, request) => {
        const sessionId = `10000000-0000-4000-8000-${String(starts.length + 1).padStart(12, "0")}`;
        starts.push(sessionId);
        startedSources.push(request.source);
        startEntered.resolve();
        takeovers.push(request.takeover);
        if (options.takenOver && !request.takeover)
          throw new RemoteDesktopError({ reason: "in_use" });
        if (options.holdStart && starts.length === 1) await startGate.promise;
        return {
          sessionId,
          clientNonce:
            options.wrongNonce === "start"
              ? "20000000-0000-4000-8000-000000000002"
              : offer.clientNonce,
          hostFingerprint: request.hostFingerprint,
          answer: offer.offer,
          expiresAt: 30_000,
        };
      },
      renew: async (_environmentId, input) => {
        if (renewFailure) throw renewFailure;
        return { ...input, expiresAt: 30_000 };
      },
      restart: async (_environmentId, input) => {
        restartCount++;
        if (options.apple === "rotate") throw new RemoteDesktopError({ reason: "transport" });
        if (holdRestart) await restartGate.promise;
        return {
          ...input,
          clientNonce:
            options.wrongNonce === "restart"
              ? "20000000-0000-4000-8000-000000000002"
              : offer.clientNonce,
          hostFingerprint,
          answer: offer.offer,
          expiresAt: 30_000,
        };
      },
      stop: async (environmentId, input) => {
        stoppedEnvironments.push(environmentId);
        stops.push(input.sessionId);
      },
    },
  };
  const session = new RemoteDesktopSession(dependencies);
  return {
    session,
    starts,
    stops,
    accepted,
    takeovers,
    startedSources,
    emitters,
    stoppedEnvironments,
    restartGate,
    startGate,
    startEntered,
    statusReads: () => statusReads,
    holdRestart: () => {
      holdRestart = true;
    },
    failRenew: (error: unknown) => {
      renewFailure = error;
    },
    restartCount: () => restartCount,
    restartConfigurations,
    [Symbol.dispose]() {
      session.stop();
      vi.useRealTimers();
    },
  };
}

describe("remote desktop network recovery", () => {
  it("waits for T3 signaling to reconnect without exhausting media attempts", async () => {
    let ready = true;
    using f = setup({ signalingReady: () => ready });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    ready = false;
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(f.session.snapshot().phase).toBe("recovering");
    expect(f.statusReads()).toBe(1);
    ready = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(f.starts).toHaveLength(2);
    f.session.transportState({ state: "connected" });
    expect(f.session.snapshot().phase).toBe("connected");
  });

  it("keeps the picture while T3 signaling is down, until the host ends the lease", async () => {
    using f = setup();
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.failRenew({ _tag: "ConnectionTransientError" });
    await vi.advanceTimersByTimeAsync(25_000);
    expect(f.session.snapshot().phase).toBe("connected");
    expect(f.stops).toEqual([]);
    f.session.transportState({ state: "closed" });
    expect(f.session.snapshot().phase).toBe("recovering");
    f.failRenew(undefined);
    await vi.advanceTimersByTimeAsync(500);
    expect(f.starts).toHaveLength(2);
  });

  it("still stops for a real authorization denial on a connected T3 session", async () => {
    using f = setup({ signalingReady: () => true });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.failRenew(
      new EnvironmentAuthorizationError({
        message: "Desktop control was denied.",
        requiredScope: "orchestration:operate",
        requiredPermission: "desktop:operate",
      }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.session.snapshot().phase).toBe("idle");
    expect(f.starts).toHaveLength(1);
  });

  it("keeps retrying transient signaling lookup failures until Sled returns", async () => {
    let unavailable = true;
    using f = setup({
      retryStatusFailure: () =>
        unavailable ? { _tag: "EnvironmentRpcUnavailableError" } : undefined,
    });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(120_000);
    unavailable = false;
    await vi.advanceTimersByTimeAsync(500);
    expect(f.starts).toHaveLength(2);
  });

  it("moves an unusable direct stream to TURN while retaining its authenticated lease", async () => {
    using f = setup();
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "path", path: "direct" });
    f.session.transportState({ state: "degraded" });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.restartCount()).toBe(1);
    expect(f.restartConfigurations[0]).toMatchObject({ relayOnly: true });
    expect(f.starts).toHaveLength(1);
    expect(f.stops).toHaveLength(0);
    f.session.transportState({ state: "path", path: "relayed" });
    f.session.transportState({ state: "recovered" });
    f.session.transportState({ state: "needsRestart" });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.restartConfigurations[1]).toMatchObject({ relayOnly: true });
    f.session.transportState({ state: "network", available: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.restartConfigurations[2]).toMatchObject({ relayOnly: false });
  });

  it("does not force TURN when the host has no configured relay", async () => {
    using f = setup({ relayAvailable: () => false });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "path", path: "direct" });
    f.session.transportState({ state: "degraded" });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.restartCount()).toBe(0);
    expect(f.session.snapshot().phase).toBe("connected");
  });
  it("starts over once when a login for the relay comes while nothing gets through", async () => {
    let relayAvailable = false;
    using f = setup({ relayAvailable: () => relayAvailable });
    await f.session.connect(target);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(f.starts).toHaveLength(1);
    relayAvailable = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(f.stops).toEqual([f.starts[0]]);
    f.session.transportState({ state: "connected" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.starts).toHaveLength(2);
    expect(f.session.snapshot().phase).toBe("connected");
  });
  it.each([
    ["Notes — Plan", { "window:9:2": "Notes — Plan" }, "window:9:2"],
    ["Notes — Plan", { "window:7:1": "Mail — Inbox" }, undefined],
    ["Notes — Plan", { "window:9:2": "Notes — Ideas" }, "window:9:2"],
    ["Notes — Plan", { "window:9:2": "Notes — Ideas", "window:8:2": "Notes — Todo" }, undefined],
    ["plan.txt - Notepad", { "window:7:1": "ideas.txt - Notepad" }, "window:7:1"],
  ])("reopens %j from %j only when it is still that app", async (label, windows, opened) => {
    const sources = Object.entries(windows).map(([id, label]) => ({ id, label }));
    using f = setup({ apple: "rotate", sources });
    await f.session.connect({ ...target, saved: { id: "window:7:1", label } });
    expect(f.startedSources).toEqual([opened]);
    expect(f.session.snapshot().appWindow).toBe(opened !== undefined);
  });
  it("does not admit a desktop session before the Mac grants screen permission", async () => {
    using f = setup({ deniedPermissions: true });
    await f.session.connect(target);
    expect(f.starts).toHaveLength(0);
    expect(f.session.snapshot().error).toContain("permissions");
  });
  it("stops a late native admission after the user has disconnected", async () => {
    using f = setup({ holdStart: true });
    const pending = f.session.connect(target);
    await f.startEntered.promise;
    f.session.stop();
    f.startGate.resolve();
    await pending;
    expect(f.stops).toEqual([f.starts[0]]);
    expect(f.session.snapshot().phase).toBe("idle");
  });

  it("waits for native input teardown and discards the old host's late answer when switching", async () => {
    const closeGate = Promise.withResolvers<void>();
    let switching = false;
    using f = setup({
      holdStart: true,
      closeNativeSession: () => (switching ? closeGate.promise : Promise.resolve()),
    });
    const previous = f.session.connect(target);
    await f.startEntered.promise;
    const next = { environmentId: EnvironmentId.make("test-pc"), label: "Windows PC" };
    switching = true;
    const pending = f.session.connect(next);
    f.startGate.resolve();
    await previous;
    expect(f.starts).toHaveLength(1);
    expect(f.accepted).toEqual([]);
    expect(f.stoppedEnvironments).toEqual([target.environmentId]);
    closeGate.resolve();
    await pending;
    await f.session.connect(next);
    expect(f.starts).toHaveLength(2);
    expect(f.accepted).toEqual([f.starts[1]]);
    f.emitters[1]!({ state: "connected" });
    f.emitters[0]!({ state: "closed" });
    expect(f.session.snapshot()).toMatchObject({ host: next.label, phase: "connected" });
    expect(f.stoppedEnvironments).toEqual([target.environmentId]);
  });

  it("releases the active host lease while native input teardown gates a new offer", async () => {
    const closeGate = Promise.withResolvers<void>();
    let switching = false;
    using f = setup({
      closeNativeSession: () => (switching ? closeGate.promise : Promise.resolve()),
    });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    switching = true;
    const next = { environmentId: EnvironmentId.make("test-pc"), label: "Windows PC" };
    const pending = f.session.connect(next);
    expect(f.stoppedEnvironments).toEqual([target.environmentId]);
    expect(f.stops).toEqual([f.starts[0]]);
    await Promise.resolve();
    expect(f.starts).toHaveLength(1);
    closeGate.resolve();
    await pending;
    expect(f.starts).toHaveLength(2);
    expect(f.accepted).toEqual(f.starts);
  });

  it.each(["start", "restart"] as const)(
    "rejects a mismatched %s answer and releases the lease",
    async (wrongNonce) => {
      using f = setup({ wrongNonce });
      await f.session.connect(target);
      if (wrongNonce === "restart") {
        f.session.transportState({ state: "connected" });
        f.session.transportState({ state: "needsRestart" });
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(f.session.snapshot().phase).toBe("idle");
      expect(f.accepted).toHaveLength(wrongNonce === "restart" ? 1 : 0);
      expect(f.stops).toEqual(f.starts);
    },
  );

  it("does not downgrade an Apple stream to the legacy tunnel when the RTP pin disappears", async () => {
    using f = setup({ apple: "lostPin" });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(500);
    expect(f.starts).toHaveLength(1);
    expect(f.stops).toEqual(f.starts);
    expect(f.session.snapshot().phase).toBe("idle");
  });

  it("reopens the computer when the app returns, unless that took too long", async () => {
    using f = setup({ apple: "rotate" });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    for (const [away, phase, starts] of [
      [60_000, "recovering", 2],
      [11 * 60_000, "idle", 2],
    ] as const) {
      f.session.pause();
      // The view reports the same thing after the app does.
      f.session.transportState({ state: "paused" });
      await vi.advanceTimersByTimeAsync(away);
      expect(f.stops).toHaveLength(starts - (phase === "idle" ? 0 : 1));
      f.session.resume();
      await vi.advanceTimersByTimeAsync(0);
      expect(f.session.snapshot().phase).toBe(phase);
      expect(f.starts).toHaveLength(starts);
      f.session.transportState({ state: "connected" });
    }
    // Only a new choice may take the computer over from another device.
    expect(f.takeovers).toEqual([true, undefined]);
  });

  it("reopens the same computer with another source, and never takes it over to do so", async () => {
    using f = setup({ apple: "rotate" });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    const source = { id: "window:7", label: "Notes", pin: "D".repeat(43) };
    await f.session.change({ source: { ...source, environmentId: target.environmentId } });
    expect(f.session.snapshot()).toMatchObject({ phase: "recovering", appWindow: true });
    f.session.transportState({ state: "connected" });
    await f.session.change({ audio: true });
    f.session.transportState({ state: "connected" });
    expect(f.session.snapshot().phase).toBe("connected");
    expect(f.startedSources).toEqual([undefined, "window:7", "window:7"]);
    expect(f.takeovers).toEqual([true, undefined, undefined]);
    expect(f.stops).toEqual(f.starts.slice(0, 2));
  });

  it("stops instead of taking the computer back after another device connects", async () => {
    using f = setup({ apple: "rotate", takenOver: true });
    await f.session.connect({ ...target, quality: "smooth" });
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.takeovers).toEqual([true, undefined]);
    expect(f.session.snapshot()).toMatchObject({ phase: "idle", takenOver: true });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    expect(f.session.snapshot()).toMatchObject({ phase: "connected", takenOver: false });
  });

  it("does not restart an Apple stream after the host disables sharing", async () => {
    using f = setup({ apple: "disabled" });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "needsRestart" });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.restartCount()).toBe(0);
    expect(f.stops).toHaveLength(1);
    expect(f.session.snapshot().phase).toBe("idle");
  });

  it("rejects a legacy offer from a viewer that selected RTP", async () => {
    using f = setup({ apple: "wrongMode" });
    await f.session.connect(target);
    expect(f.starts).toHaveLength(0);
    expect(f.session.snapshot().error).toBeTruthy();
  });

  it("reopens a pinned Apple session if the host cannot rotate TURN credentials in place", async () => {
    using f = setup({ apple: "rotate" });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    await vi.advanceTimersByTimeAsync(3_300_000);
    expect(f.restartCount()).toBe(1);
    expect(f.stops).toEqual(f.starts);
    await vi.advanceTimersByTimeAsync(500);
    expect(f.starts).toHaveLength(2);
    expect(f.accepted).toEqual(f.starts);
    f.emitters[0]!({ state: "closed" });
    f.emitters[1]!({ state: "connected" });
    expect(f.session.snapshot().phase).toBe("connected");
  });

  it("never silently follows a changed host identity during recovery", async () => {
    using f = setup({ changedHost: true });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(500);
    expect(f.session.snapshot().phase).toBe("idle");
    expect(f.starts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.statusReads()).toBe(2);
  });

  it.each([
    ["the whole desktop", undefined, {}, [undefined, undefined]],
    [
      "the same window",
      "Notes — Plan",
      { "window:9:2": "Notes — Plan" },
      ["window:7:1", "window:9:2"],
    ],
    ["no other window", "Notes — Plan", { "window:7:1": "Mail — Inbox" }, ["window:7:1"]],
  ])("returns to %s after the stream host restarts", async (_, label, windows, opened) => {
    const sources = Object.entries(windows).map(([id, label]) => ({ id, label }));
    using f = setup({ apple: "rotate", changedHost: true, sources });
    const { environmentId } = target;
    const source = label && { id: "window:7:1", label, pin: "D".repeat(43), environmentId };
    await f.session.connect({ ...target, ...(source ? { source } : {}) });
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(500);
    expect(f.startedSources).toEqual(opened);
    expect(f.session.snapshot().phase).toBe(opened.length === 2 ? "recovering" : "idle");
  });

  it("waits for a host that is still starting, but only until the recovery deadline", async () => {
    let starting = true;
    using f = setup({
      retryStatusFailure: () => starting && new RemoteDesktopError({ reason: "unavailable" }),
    });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(10_000);
    starting = false;
    await vi.advanceTimersByTimeAsync(500);
    expect(f.starts).toHaveLength(2);
    f.session.transportState({ state: "connected" });
    starting = true;
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(f.session.snapshot().phase).toBe("idle");
  });

  it("limits failed reconnects instead of retrying indefinitely", async () => {
    using f = setup({ failRetries: true });
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(119_000);
    expect(f.session.snapshot().phase).toBe("recovering");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(f.session.snapshot().phase).toBe("idle");
    expect(f.statusReads()).toBeLessThan(35);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.statusReads()).toBeLessThan(35);
  });
  it("tells a network that blocks the picture from a computer that shows none", async () => {
    using f = setup();
    await f.session.connect(target);
    f.session.transportState({ state: "closed" });
    expect(f.session.snapshot()).toMatchObject({ phase: "idle", blocked: true });
    await f.session.connect(target);
    f.session.transportState({ state: "path", path: "direct" });
    f.session.transportState({ state: "closed" });
    expect(f.session.snapshot()).toMatchObject({ phase: "idle", blocked: false });
    f.failRenew(new RemoteDesktopError({ reason: "not_found" }));
    await f.session.connect(target);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(f.session.snapshot()).toMatchObject({ phase: "idle", blocked: true });
  });
  it("keeps a connection that came back by itself", async () => {
    using f = setup();
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "needsRestart" });
    f.session.transportState({ state: "recovered" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(f.restartCount()).toBe(0);
    expect(f.session.snapshot().phase).toBe("connected");
  });
  it("coalesces network changes during restart and keeps the original session", async () => {
    using f = setup();
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.holdRestart();
    f.session.transportState({ state: "network", available: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.restartCount()).toBe(1);
    f.session.transportState({ state: "needsRestart" });
    f.session.transportState({ state: "needsRestart" });
    f.restartGate.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.restartCount()).toBe(2);
    expect(f.starts).toHaveLength(1);
    expect(f.stops).toHaveLength(0);
  });

  it.each(["header", "settings"])("never reconnects after an explicit %s stop", async (source) => {
    using f = setup();
    expect(f.session.snapshot().environmentId).toBeNull();
    await f.session.connect(target);
    expect(f.session.snapshot().environmentId).toBe(target.environmentId);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "network", available: false });
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(f.starts).toHaveLength(1);
    f.session.transportState({ state: "network", available: true });
    if (source === "settings") f.session.transportState({ state: "stopRequested" });
    else f.session.stop();
    expect(f.session.snapshot().phase).toBe("idle");
    expect(f.session.snapshot().environmentId).toBeNull();
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.starts).toHaveLength(1);
    expect(f.session.snapshot().phase).toBe("idle");
  });

  it("reconnects a lost stream once with the same pinned host", async () => {
    using f = setup();
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "closed" });
    expect(f.session.snapshot().phase).toBe("recovering");
    await vi.advanceTimersByTimeAsync(500);
    expect(f.starts).toHaveLength(2);
    expect(f.stops).toEqual([f.starts[0]]);
    f.session.transportState({ state: "connected" });
    expect(f.session.snapshot().phase).toBe("connected");
  });

  it("ends recovery on revoked authority instead of creating a replacement session", async () => {
    using f = setup();
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.failRenew(new RemoteDesktopError({ reason: "revoked" }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.session.snapshot().phase).toBe("idle");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.starts).toHaveLength(1);
    expect(f.stops).toEqual([f.starts[0]]);
  });

  it("gives up on an offline recovery within its deadline", async () => {
    using f = setup();
    await f.session.connect(target);
    f.session.transportState({ state: "connected" });
    f.session.transportState({ state: "network", available: false });
    f.session.transportState({ state: "closed" });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(f.session.snapshot().phase).toBe("idle");
    f.session.transportState({ state: "network", available: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.starts).toHaveLength(1);
  });
});
