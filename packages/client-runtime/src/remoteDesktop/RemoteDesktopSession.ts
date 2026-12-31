// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- Session deadlines run in browser and native callbacks outside an Effect runtime.
import { msg } from "gt-i18n";
import {
  RemoteDesktopError,
  type RemoteDesktopAnswer,
  type RemoteDesktopConnectivity,
  type RemoteDesktopLease,
  type RemoteDesktopRestartInput,
  type RemoteDesktopSessionInput,
  type RemoteDesktopStartInput,
  type RemoteDesktopQuality,
  type RemoteDesktopStatus,
  type RemoteDesktopSource,
} from "@t3tools/contracts/remoteDesktop";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import type { DesktopFileProgress, DesktopFileResult } from "./files.ts";
import { findDesktopSource } from "./preferences.ts";

const isRemoteDesktopError = Schema.is(RemoteDesktopError);

/** `trip` is how many milliseconds the computer took to answer just now. */
export interface DesktopTransport {
  createOffer(
    hostFingerprint: string,
    connectivity?: RemoteDesktopConnectivity,
    trip?: number,
  ): Promise<RemoteDesktopStartInput>;
  restart(
    connectivity: RemoteDesktopConnectivity,
    trip?: number,
  ): Promise<RemoteDesktopRestartInput>;
  acceptAnswer(answer: RemoteDesktopAnswer): Promise<void>;
  toggleKeyboard?(): Promise<void>;
  hideKeyboard?(): void;
  /** Reports the route and how long it takes again. */
  measure?(): void;
  clipboard?(direction: "send" | "receive"): Promise<boolean>;
  sendText?(text: string): boolean;
  setTrackpad?(trackpad: boolean): void;
  /** Fits the shared app window to a size in points. Displays ignore it. */
  resize?(width: number, height: number): boolean;
  /** Without a file, the device shows its own picker, of photos or of files. */
  sendFile?(
    progress: DesktopFileProgress,
    file?: File,
    photos?: boolean,
  ): Promise<DesktopFileResult>;
  receiveFile?(progress: DesktopFileProgress): Promise<DesktopFileResult>;
  close(): Promise<void>;
}
export interface DesktopSessionDependencies {
  readonly transport?:
    | RemoteDesktopStartInput["transport"]
    | ((status: RemoteDesktopStatus) => RemoteDesktopStartInput["transport"]);
  readonly signalingReady?: (environmentId: EnvironmentId) => boolean;
  readonly trace?: (
    environmentId: EnvironmentId,
    event: Readonly<Record<string, string | boolean>>,
  ) => void;
  readonly createTransport: (
    emit: (event: DesktopTransportState) => void,
    transport: RemoteDesktopStartInput["transport"],
    audio: boolean,
    trackpad: boolean,
    quality: RemoteDesktopQuality,
  ) => DesktopTransport | null;
  readonly rpc: {
    readonly status: (
      environmentId: EnvironmentId,
      includeSources?: boolean,
    ) => Promise<RemoteDesktopStatus>;
    readonly start: (
      environmentId: EnvironmentId,
      input: RemoteDesktopStartInput,
    ) => Promise<RemoteDesktopAnswer>;
    readonly renew: (
      environmentId: EnvironmentId,
      input: RemoteDesktopSessionInput,
    ) => Promise<RemoteDesktopLease>;
    readonly restart: (
      environmentId: EnvironmentId,
      input: RemoteDesktopRestartInput,
    ) => Promise<RemoteDesktopAnswer>;
    readonly stop: (
      environmentId: EnvironmentId,
      input: RemoteDesktopSessionInput,
    ) => Promise<void>;
  };
}
export type DesktopSource = RemoteDesktopSource & {
  readonly pin: string;
  readonly environmentId: EnvironmentId;
};
interface Target {
  readonly source?: DesktopSource | undefined;
  /** An earlier choice to open again if the computer still has it. */
  readonly saved?: RemoteDesktopSource | undefined;
  readonly trackpad?: boolean;
  readonly refreshHz?: number;
  readonly quality?: RemoteDesktopQuality;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly audio?: boolean;
}
interface Intent {
  target: Target;
  source: DesktopSource | undefined;
  hostFingerprint: string | null;
  transport: RemoteDesktopStartInput["transport"];
  canRecover: boolean;
  attempts: number;
  relayAvailable: boolean;
  preferRelay: boolean;
}
interface Lease {
  readonly clientNonce: string;
  readonly sessionId: string;
  refreshAt: number;
}
interface Snapshot {
  readonly keyboardAvailable?: boolean;
  readonly phase: "idle" | "connecting" | "connected" | "recovering";
  readonly environmentId: EnvironmentId | null;
  readonly host: string;
  readonly path: "direct" | "relayed" | null;
  /** Milliseconds to the computer and back, when last measured. */
  readonly trip?: number | undefined;
  readonly error: string | null;
  /** The connection ended because another device took over the computer. */
  readonly takenOver?: boolean;
  /** The computer answered, but the network between lets no picture through. */
  readonly blocked?: boolean;
  /** Shows one app window, which `resize` can fit to this screen. */
  readonly appWindow?: boolean;
}
export interface DesktopTransportState {
  readonly state:
    | "connected"
    | "connecting"
    | "closed"
    | "stopRequested"
    | "paused"
    | "path"
    | "network"
    | "needsRestart"
    | "degraded"
    | "recovered";
  readonly path?: "direct" | "relayed";
  readonly trip?: number | undefined;
  readonly available?: boolean;
}
// oxlint-disable-next-line effecttsgo/extends-native-error -- Internal sentinels stay inside this Promise-based native controller.
class ConnectionLost extends Error {}
// oxlint-disable-next-line effecttsgo/extends-native-error -- Internal sentinels stay inside this Promise-based native controller.
class SetupRequired extends Error {}
function tagged(error: unknown, tag: string): boolean {
  return typeof error === "object" && error !== null && "_tag" in error && error._tag === tag;
}
function transientSignaling(error: unknown): boolean {
  return (
    tagged(error, "ConnectionTransientError") || tagged(error, "EnvironmentRpcUnavailableError")
  );
}
/** The host allows 30 s, but a failed renewal reveals a lost host before WebRTC's own 5 s. */
const renewEvery = 2_000;
/** Plane, train and phone networks can drop out for a minute. */
const recoveryLimit = 120_000;
/** How long a call took, in milliseconds. One that an outage held up says nothing about the network. */
const tripSince = (asked: number) => Math.min(Date.now() - asked, 2_000);
/** After this long away, opening the app no longer reopens the computer by itself. */
const pauseLimit = 10 * 60_000;
function retryable(error: unknown): boolean {
  if (error instanceof ConnectionLost) return true;
  if (isRemoteDesktopError(error))
    return [
      "transport",
      "unavailable",
      "authorization_unavailable",
      "expired",
      "not_found",
    ].includes(error.reason);
  return transientSignaling(error);
}
const initialFailure = msg(
  "Couldn't connect. Check that Remote Desktop is enabled on the computer and that its Sled connection allows Control desktop.",
);
const recoveryFailure = msg(
  "The connection couldn't recover. Check the computer's connection and reconnect.",
);
const takenOver = "Another device is using this computer. Connect again to take over.";
const refreshAt = (connectivity: RemoteDesktopStatus["connectivity"]) =>
  connectivity?.relayAvailable ? connectivity.expiresAt - 300_000 : Number.POSITIVE_INFINITY;

/** Owns one user-requested session. The transport owns media and input. */
export class RemoteDesktopSession {
  private state: Snapshot = {
    phase: "idle",
    environmentId: null,
    host: "",
    path: null,
    error: null,
  };
  private readonly listeners = new Set<() => void>();
  private intent: Intent | null = null;
  private transport: DesktopTransport | undefined;
  private lease: Lease | null = null;
  private generation = 0;
  private closing: Promise<void> | undefined;
  private networkAvailable = true;
  private pathVersion = 0;
  private handledPathVersion = 0;
  private busy = false;
  private attempting = false;
  private tickTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private recoveryDeadline: ReturnType<typeof setTimeout> | undefined;
  private healthyTimer: ReturnType<typeof setTimeout> | undefined;
  private pausedAt: number | undefined;

  private readonly dependencies: DesktopSessionDependencies;

  constructor(dependencies: DesktopSessionDependencies) {
    this.dependencies = dependencies;
  }
  private trace(kind: string, error?: unknown) {
    if (!this.intent || !this.dependencies.trace) return;
    const detail: Record<string, string | boolean> = { kind, phase: this.state.phase };
    if (typeof error === "object" && error !== null) {
      for (const key of ["_tag", "reason", "requiredScope"]) {
        if (key in error) {
          const field = Reflect.get(error, key);
          if (typeof field === "string" && /^[\w:-]{1,80}$/.test(field))
            detail[key === "_tag" ? "tag" : key] = field;
        }
      }
    }
    this.dependencies.trace?.(this.intent.target.environmentId, detail);
  }
  snapshot = (): Snapshot => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(change: Partial<Snapshot>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
  private hostPin(status: RemoteDesktopStatus, intent: Intent) {
    if (
      status.permissions &&
      (!status.permissions.screenRecording || !status.permissions.accessibility)
    )
      throw new SetupRequired(
        msg("Set up Remote Desktop permissions on the computer, then reconnect."),
      );
    if (!status.available || !status.enabled || !status.remoteEnabled || !status.internetEnabled)
      throw new RemoteDesktopError({ reason: "disabled" });
    if (!intent.hostFingerprint) {
      const selector = this.dependencies.transport;
      intent.transport = typeof selector === "function" ? selector(status) : selector;
    }
    return intent.transport === "rtp-v1" ? status.rtpFingerprint : status.hostFingerprint;
  }
  private current(run: number, intent: Intent) {
    return run === this.generation && intent === this.intent;
  }
  private releaseTransport() {
    this.generation++;
    clearTimeout(this.tickTimer);
    this.tickTimer = undefined;
    clearTimeout(this.healthyTimer);
    this.healthyTimer = undefined;
    this.busy = false;
    this.attempting = false;
    const active = this.lease;
    this.lease = null;
    const transport = this.transport;
    this.transport = undefined;
    if (transport) {
      this.closing = transport
        .close()
        .catch(() => undefined)
        .finally(() => {
          this.closing = undefined;
        });
    }
    if (active && this.intent)
      void this.dependencies.rpc
        .stop(this.intent.target.environmentId, { sessionId: active.sessionId })
        .catch(() => undefined);
  }
  private release() {
    this.pausedAt = undefined;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    clearTimeout(this.recoveryDeadline);
    this.recoveryDeadline = undefined;
    this.releaseTransport();
  }
  stop = () => {
    this.release();
    this.intent = null;
    this.update({
      phase: "idle",
      environmentId: null,
      path: null,
      error: null,
      takenOver: false,
      blocked: false,
    });
  };
  /** A phone can't stream in the background. `resume` reopens what was on screen. */
  pause = () => {
    if (!this.intent || this.pausedAt !== undefined) return;
    if (!this.intent.canRecover) {
      this.stop();
      return;
    }
    this.release();
    this.pausedAt = Date.now();
    this.update({ phase: "recovering", path: null });
  };
  resume = () => {
    const intent = this.intent;
    if (!intent || this.pausedAt === undefined) return;
    if (Date.now() - this.pausedAt > pauseLimit) {
      this.stop();
      return;
    }
    this.pausedAt = undefined;
    intent.attempts = 0;
    this.networkAvailable = true;
    this.startRecoveryDeadline();
    void this.attempt(intent, true);
  };
  private fail(message: string, cause?: "takenOver" | "blocked") {
    this.stop();
    this.update({
      error: message,
      takenOver: cause === "takenOver",
      blocked: cause === "blocked",
    });
  }
  /** The computer answered, so without a path to it the network is the problem. */
  private get obstacle() {
    return this.lease && !this.state.path ? "blocked" : undefined;
  }
  currentEnvironment() {
    return this.intent?.target.environmentId;
  }
  toggleKeyboard = () => {
    if (this.state.phase === "connected") {
      void this.transport?.toggleKeyboard?.().catch(() => undefined);
    }
  };
  hideKeyboard = () => this.transport?.hideKeyboard?.();
  measure = () => {
    if (this.state.phase === "connected") this.transport?.measure?.();
  };
  async clipboard(direction: "send" | "receive") {
    if (this.state.phase !== "connected") return false;
    return this.transport?.clipboard?.(direction) ?? false;
  }

  sendText(text: string) {
    return this.state.phase === "connected" && this.transport?.sendText?.(text) === true;
  }
  get canMoveFiles() {
    return this.transport?.sendFile !== undefined;
  }
  resize(width: number, height: number) {
    return this.state.phase === "connected" && this.transport?.resize?.(width, height) === true;
  }
  async sendFile(
    progress: DesktopFileProgress,
    file?: File,
    photos?: boolean,
  ): Promise<DesktopFileResult> {
    if (this.state.phase !== "connected") return "failed";
    return this.transport?.sendFile?.(progress, file, photos) ?? "failed";
  }
  async receiveFile(progress: DesktopFileProgress): Promise<DesktopFileResult> {
    if (this.state.phase !== "connected") return "failed";
    return this.transport?.receiveFile?.(progress) ?? "failed";
  }
  async sources(environmentId: EnvironmentId): Promise<DesktopSource[]> {
    const status = await this.dependencies.rpc.status(environmentId, true);
    const pin = status.rtpFingerprint;
    if (!pin || !status.enabled || !status.remoteEnabled || !status.internetEnabled) return [];
    return (status.sources ?? []).map((source) => ({ ...source, pin, environmentId }));
  }
  async connect(target: Target) {
    if (this.currentEnvironment() === target.environmentId) return;
    this.stop();
    const intent: Intent = {
      target,
      source: target.source,
      hostFingerprint: null,
      transport: undefined,
      canRecover: false,
      attempts: 0,
      relayAvailable: false,
      preferRelay: false,
    };
    this.intent = intent;
    await this.attempt(intent, false);
  }
  setTrackpad(trackpad: boolean) {
    if (!this.intent) return;
    this.intent.target = { ...this.intent.target, trackpad };
    this.transport?.setTrackpad?.(trackpad);
  }
  /** Reopens the session with what the computer only reads when one starts. */
  async change(patch: Pick<Target, "audio" | "quality" | "source">) {
    const previous = this.intent;
    if (!previous) return;
    if (this.pausedAt !== undefined) {
      previous.target = { ...previous.target, ...patch };
      if (patch.source) previous.source = patch.source;
      return;
    }
    this.release();
    const intent: Intent = {
      ...previous,
      target: { ...previous.target, ...patch },
      source: patch.source ?? previous.source,
      attempts: 0,
    };
    this.intent = intent;
    if (intent.canRecover) this.startRecoveryDeadline();
    await this.attempt(intent, intent.canRecover);
  }
  private async attempt(intent: Intent, recovering: boolean) {
    if (recovering && this.dependencies.signalingReady?.(intent.target.environmentId) === false) {
      this.waitForSignaling();
      this.scheduleRetry();
      return;
    }
    if (this.intent !== intent) return;
    this.releaseTransport();
    const teardown = this.closing;
    this.attempting = true;
    const run = this.generation;
    this.handledPathVersion = this.pathVersion;
    this.update({
      phase: recovering ? "recovering" : "connecting",
      environmentId: intent.target.environmentId,
      host: intent.target.label,
      path: null,
      error: null,
      takenOver: false,
      blocked: false,
      appWindow: intent.source?.id.startsWith("window:") === true,
    });
    if (!recovering)
      this.recoveryDeadline ??= setTimeout(() => this.fail(initialFailure, this.obstacle), 45_000);
    const environmentId = intent.target.environmentId;
    let mediaAttempted = false;
    try {
      this.trace("status-start");
      const saved = recovering || intent.source ? undefined : intent.target.saved;
      // A status with sources has no relay configuration, so it never replaces the plain one.
      const list = () => this.dependencies.rpc.status(environmentId, true).catch(() => undefined);
      const listing = saved && list();
      const asked = Date.now();
      const status = await this.dependencies.rpc.status(environmentId);
      const trip = tripSince(asked);
      this.trace("status-done");
      if (!this.current(run, intent)) return;
      const pin = this.hostPin(status, intent);
      if (!pin) throw new RemoteDesktopError({ reason: "disabled" });
      const replaced = intent.hostFingerprint !== null && pin !== intent.hostFingerprint;
      // RTP certificates last one host launch, and Sled's own connection vouches for the new one.
      // The byte tunnel's fingerprint is the computer's lasting identity, so it may never change.
      if (replaced && intent.transport !== "rtp-v1")
        throw new RemoteDesktopError({ reason: "identity_mismatch" });
      // The computer may have restarted, and ids are reused, so find the same window again.
      const wanted = replaced ? intent.source : saved;
      if (wanted && intent.transport === "rtp-v1") {
        const listed = await (listing ?? list());
        if (!this.current(run, intent)) return;
        if (!listed) throw new ConnectionLost();
        const found = findDesktopSource(listed.sources ?? [], wanted);
        if (found) {
          intent.source = { ...found, pin, environmentId };
          this.update({ appWindow: found.id.startsWith("window:") });
        }
      }
      const source = intent.source;
      if (
        source &&
        (source.pin !== pin ||
          source.environmentId !== environmentId ||
          intent.transport !== "rtp-v1")
      )
        throw new RemoteDesktopError({ reason: "identity_mismatch" });
      intent.hostFingerprint = pin;
      intent.relayAvailable = status.connectivity?.relayAvailable === true;
      await teardown;
      if (!this.current(run, intent)) return;
      const transport = this.dependencies.createTransport(
        (event) => {
          if (this.current(run, intent)) this.transportState(event);
        },
        intent.transport,
        intent.target.audio === true,
        intent.target.trackpad === true,
        intent.target.quality ?? "sharp",
      );
      if (!transport) throw new ConnectionLost();
      this.transport = transport;
      if (recovering) {
        intent.attempts++;
        mediaAttempted = true;
      }
      const offer = await transport.createOffer(
        pin,
        status.connectivity && {
          ...status.connectivity,
          relayOnly: status.connectivity.relayOnly || (intent.preferRelay && intent.relayAvailable),
        },
        trip,
      );
      if (!this.current(run, intent)) return;
      if (offer.hostFingerprint !== intent.hostFingerprint || offer.transport !== intent.transport)
        throw new RemoteDesktopError({ reason: "identity_mismatch" });
      const answer = await this.dependencies.rpc.start(environmentId, {
        ...offer,
        ...(source ? { source: source.id } : {}),
        ...(intent.transport === "rtp-v1"
          ? {
              ...(intent.target.quality ? { quality: intent.target.quality } : {}),
              ...(recovering ? {} : { takeover: true }),
            }
          : {}),
        ...(offer.display && intent.target.refreshHz
          ? { display: { ...offer.display, refreshHz: intent.target.refreshHz } }
          : {}),
      });
      if (!this.current(run, intent)) {
        void this.dependencies.rpc
          .stop(environmentId, { sessionId: answer.sessionId })
          .catch(() => undefined);
        return;
      }
      this.lease = {
        sessionId: answer.sessionId,
        clientNonce: offer.clientNonce,
        refreshAt: refreshAt(status.connectivity),
      };
      if (
        answer.hostFingerprint !== intent.hostFingerprint ||
        answer.clientNonce !== offer.clientNonce
      )
        throw new RemoteDesktopError({ reason: "identity_mismatch" });
      // Accepting can wait for the first picture, which the lease and the relay must not.
      this.scheduleTick(renewEvery);
      await transport.acceptAnswer(answer);
      if (!this.current(run, intent)) return;
      this.attempting = false;
    } catch (error) {
      this.trace("attempt-error", error);
      if (!this.current(run, intent)) return;
      if (error instanceof SetupRequired) {
        this.fail(error.message);
        return;
      }
      if (isRemoteDesktopError(error) && error.reason === "in_use") {
        this.fail(takenOver, "takenOver");
        return;
      }
      if (recovering) {
        if (transientSignaling(error)) this.waitForSignaling();
        // A host that is still starting answers soon, so ask again until the recovery deadline.
        else if (
          !mediaAttempted &&
          !(isRemoteDesktopError(error) && error.reason === "unavailable")
        )
          intent.attempts++;
        this.recover(error);
      } else this.fail(initialFailure);
    }
  }
  private startRecoveryDeadline() {
    if (this.recoveryDeadline !== undefined) return;
    this.recoveryDeadline = setTimeout(
      () => this.fail(recoveryFailure, this.obstacle),
      recoveryLimit,
    );
  }
  /** Time without a Sled connection doesn't count against the desktop's own recovery. */
  private waitForSignaling() {
    clearTimeout(this.recoveryDeadline);
    this.recoveryDeadline = undefined;
    this.startRecoveryDeadline();
  }
  private recover(error: unknown) {
    this.trace("recover", error);
    const intent = this.intent;
    if (!intent?.canRecover || (!retryable(error) && !transientSignaling(error))) {
      if (intent?.canRecover) this.fail(recoveryFailure);
      else {
        // A computer ends a session that never got through.
        const lost =
          error instanceof ConnectionLost ||
          (isRemoteDesktopError(error) && error.reason === "not_found");
        this.fail(initialFailure, lost ? this.obstacle : undefined);
      }
      return;
    }
    this.releaseTransport();
    this.update({ phase: "recovering", path: null });
    this.startRecoveryDeadline();
    this.scheduleRetry();
  }
  private scheduleRetry() {
    const intent = this.intent;
    if (!intent || this.retryTimer !== undefined || this.attempting || !this.networkAvailable)
      return;
    this.retryTimer = setTimeout(
      () => {
        this.retryTimer = undefined;
        if (this.intent === intent && this.networkAvailable) void this.attempt(intent, true);
      },
      Math.min(500 * 3 ** intent.attempts, 4_000),
    );
  }
  private scheduleTick(delay: number) {
    clearTimeout(this.tickTimer);
    this.tickTimer = setTimeout(() => {
      this.tickTimer = undefined;
      void this.maintain();
    }, delay);
  }
  private async maintain() {
    const intent = this.intent,
      active = this.lease;
    if (!intent || !active || this.busy) return;
    this.busy = true;
    const run = this.generation;
    try {
      this.trace("renew-start");
      const renewal = await this.dependencies.rpc.renew(intent.target.environmentId, {
        sessionId: active.sessionId,
      });
      this.trace("renew-done");
      if (!this.current(run, intent)) return;
      if (renewal.sessionId !== active.sessionId)
        throw new RemoteDesktopError({ reason: "identity_mismatch" });
      // The relay can be the only way through, and its login can come later than the session.
      const lacksRelay = () => this.state.phase !== "connected" && !intent.relayAvailable;
      const due = Date.now() >= active.refreshAt;
      if (
        this.networkAvailable &&
        (due || lacksRelay() || this.pathVersion > this.handledPathVersion)
      ) {
        const version = this.pathVersion;
        const asked = Date.now();
        const status = await this.dependencies.rpc.status(intent.target.environmentId);
        const trip = tripSince(asked);
        if (!this.current(run, intent)) return;
        if (this.hostPin(status, intent) !== intent.hostFingerprint) {
          if (intent.transport === "rtp-v1") throw new ConnectionLost();
          throw new RemoteDesktopError({ reason: "identity_mismatch" });
        }
        const relayAvailable = status.connectivity?.relayAvailable === true;
        if (this.pathVersion === this.handledPathVersion) {
          // Nothing is connected that starting over could lose, and a Mac can't add a relay to a running session.
          if (relayAvailable && lacksRelay()) {
            this.releaseTransport();
            void this.attempt(intent, intent.canRecover);
            return;
          }
          // The relay's provider may be down. A restart would give up a relay whose login has minutes left.
          if (!due || (!relayAvailable && this.state.path === "relayed")) {
            if (due) active.refreshAt = Date.now() + 30_000;
            this.busy = false;
            this.scheduleTick(renewEvery);
            return;
          }
        }
        const transport = this.transport;
        if (!status.connectivity || !transport) throw new ConnectionLost();
        intent.relayAvailable = relayAvailable;
        const offer = await transport.restart(
          {
            ...status.connectivity,
            relayOnly: status.connectivity.relayOnly || (intent.preferRelay && relayAvailable),
          },
          trip,
        );
        if (!this.current(run, intent)) return;
        if (offer.sessionId !== active.sessionId)
          throw new RemoteDesktopError({ reason: "identity_mismatch" });
        const answer = await this.dependencies.rpc.restart(intent.target.environmentId, offer);
        if (!this.current(run, intent)) return;
        if (
          answer.sessionId !== active.sessionId ||
          answer.clientNonce !== active.clientNonce ||
          answer.hostFingerprint !== intent.hostFingerprint
        )
          throw new RemoteDesktopError({ reason: "identity_mismatch" });
        await transport.acceptAnswer(answer);
        if (!this.current(run, intent)) return;
        active.refreshAt = refreshAt(status.connectivity);
        this.handledPathVersion = Math.max(this.handledPathVersion, version);
      }
      if (this.current(run, intent)) {
        this.busy = false;
        this.scheduleTick(
          this.networkAvailable && this.pathVersion > this.handledPathVersion ? 0 : renewEvery,
        );
      }
    } catch (error) {
      this.trace("maintain-error", error);
      if (!this.current(run, intent)) return;
      // Video bypasses Sled, so it can outlast a dropped Sled connection. The host ends it at lease expiry.
      if (transientSignaling(error) && this.state.phase !== "recovering") {
        this.busy = false;
        this.scheduleTick(2_000);
      } else this.recover(error);
    }
  }
  transportState(event: DesktopTransportState) {
    this.trace(
      `native-${event.state}${event.state === "network" ? (event.available ? "-online" : "-offline") : ""}`,
    );
    if (event.state === "network") this.networkAvailable = event.available === true;
    const intent = this.intent;
    if (!intent) return;
    if (event.state === "stopRequested") {
      this.stop();
      return;
    }
    if (event.state === "paused") this.pause();
    if (this.pausedAt !== undefined) return;
    if (event.state === "network" && event.available) intent.preferRelay = false;
    if (event.state === "degraded") {
      if (
        !this.lease ||
        !intent.canRecover ||
        !intent.relayAvailable ||
        intent.preferRelay ||
        this.state.path !== "direct"
      )
        return;
      intent.preferRelay = true;
    }
    if (event.state === "closed") {
      this.recover(new ConnectionLost());
      return;
    }
    if (event.state === "path" && this.lease && event.path)
      this.update({ path: event.path, trip: event.trip });
    if (event.state === "connected" && this.lease) {
      intent.canRecover = true;
      this.connected();
      clearTimeout(this.healthyTimer);
      this.healthyTimer = setTimeout(() => {
        if (this.intent === intent) intent.attempts = 0;
      }, 60_000);
    }
    if (event.state === "recovered" && this.lease && this.networkAvailable) {
      // The old way works again, so there is no need for another.
      this.handledPathVersion = this.pathVersion;
      this.connected();
    }
    if (
      (event.state === "network" || event.state === "needsRestart" || event.state === "degraded") &&
      intent.canRecover
    ) {
      this.pathVersion++;
      this.update({ phase: "recovering" });
      this.startRecoveryDeadline();
      if (this.lease) {
        if (!this.busy) this.scheduleTick(0);
      } else this.scheduleRetry();
    }
  }
  private connected() {
    clearTimeout(this.recoveryDeadline);
    this.recoveryDeadline = undefined;
    this.update({
      phase: "connected",
      keyboardAvailable: Boolean(this.transport?.toggleKeyboard),
      error: null,
    });
  }
}
