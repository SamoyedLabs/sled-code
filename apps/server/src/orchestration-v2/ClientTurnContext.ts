import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

export interface ClientTurnSender {
  readonly surface?: string | undefined;
  readonly os?: string | undefined;
  readonly deviceModel?: string | undefined;
  readonly browser?: string | undefined;
  readonly connectionMethod?: string | undefined;
  readonly isLocalDesktop?: boolean | undefined;
}

const MAX_TRACKED_THREADS = 2_000;

const stringField = (props: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const value = props[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
};

export function clientSenderFromAnalyticsProps(
  props: Readonly<Record<string, unknown>>,
  isLocalDesktop: boolean,
): ClientTurnSender {
  return {
    surface: stringField(props, "surface"),
    os: stringField(props, "clientOs") ?? stringField(props, "os"),
    deviceModel: stringField(props, "clientDeviceModel") ?? stringField(props, "deviceModel"),
    browser: stringField(props, "clientBrowser"),
    connectionMethod: stringField(props, "connectionMethod"),
    isLocalDesktop,
  };
}

function formatSurfaceLabel(sender: ClientTurnSender): string | undefined {
  if (sender.surface === "mobile") {
    const device = sender.deviceModel ?? (sender.os === "iOS" ? "iPhone/iPad" : "Mobile");
    return sender.os ? `${device} (${sender.os})` : device;
  }
  if (sender.surface === "desktop" || sender.isLocalDesktop) {
    return sender.os ? `Desktop (${sender.os})` : "Desktop";
  }
  if (sender.surface === "web") {
    const detail = [sender.browser, sender.os].filter(Boolean).join(", ");
    return detail ? `Web (${detail})` : "Web";
  }
  return undefined;
}

function formatRouteLabel(sender: ClientTurnSender): {
  readonly route: string;
  readonly remote: boolean;
} {
  if (sender.isLocalDesktop || sender.connectionMethod === "loopback") {
    return { route: "on this machine", remote: false };
  }
  switch (sender.connectionMethod) {
    case "relay":
    case "t3-connect":
    case "cloud":
      return { route: "via Sled Connect tunnel", remote: true };
    case "lan":
      return { route: "via local LAN", remote: true };
    case "tailscale":
    case "tailnet":
      return { route: "via Tailscale", remote: true };
    case "ssh":
      return { route: "via SSH", remote: true };
    case "public":
    case "direct":
      return { route: "remotely", remote: true };
    default:
      return sender.surface === "mobile"
        ? { route: "remotely", remote: true }
        : { route: "", remote: false };
  }
}

function formatClientTurnContext(sender: ClientTurnSender): string | undefined {
  const surface = formatSurfaceLabel(sender);
  if (surface === undefined) return undefined;
  const { route, remote } = formatRouteLabel(sender);
  const location = route ? ` ${route}` : "";
  const hint = remote ? ", user is remote from this machine" : "";
  return `[Client: ${surface}${location}${hint}]`;
}

interface ThreadSenderState {
  readonly pending: string | undefined;
  readonly lastDelivered: string | undefined;
}

export class ClientTurnContext extends Context.Service<
  ClientTurnContext,
  {
    readonly record: (threadId: ThreadId, sender: ClientTurnSender) => Effect.Effect<void>;
    readonly consumePromptPrefix: (threadId: ThreadId) => Effect.Effect<string | undefined>;
  }
>()("t3/orchestration-v2/ClientTurnContext") {}

const make = Effect.gen(function* () {
  const stateRef = yield* Ref.make(new Map<ThreadId, ThreadSenderState>());

  const record = Effect.fn("ClientTurnContext.record")(function* (
    threadId: ThreadId,
    sender: ClientTurnSender,
  ) {
    const formatted = formatClientTurnContext(sender);
    if (formatted === undefined) return;
    yield* Ref.update(stateRef, (current) => {
      const next = new Map(current);
      const existing = next.get(threadId);
      next.delete(threadId);
      next.set(threadId, {
        pending: formatted,
        lastDelivered: existing?.lastDelivered,
      });
      while (next.size > MAX_TRACKED_THREADS) {
        const oldest = next.keys().next().value;
        if (oldest === undefined) break;
        next.delete(oldest);
      }
      return next;
    });
  });

  const consumePromptPrefix = Effect.fn("ClientTurnContext.consumePromptPrefix")(function* (
    threadId: ThreadId,
  ) {
    return yield* Ref.modify(
      stateRef,
      (current): [string | undefined, Map<ThreadId, ThreadSenderState>] => {
        const entry = current.get(threadId);
        if (!entry?.pending || entry.pending === entry.lastDelivered) {
          return [undefined, current];
        }
        const next = new Map(current);
        next.delete(threadId);
        next.set(threadId, {
          pending: entry.pending,
          lastDelivered: entry.pending,
        });
        return [entry.pending, next];
      },
    );
  });

  return ClientTurnContext.of({ record, consumePromptPrefix });
});

export const layer = Layer.effect(ClientTurnContext, make);
