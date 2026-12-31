import {
  RemoteDesktopError,
  RemoteDesktopStartInput,
  RemoteDesktopRestartInput,
  type RemoteDesktopStatus,
} from "@t3tools/contracts/remoteDesktop";
import * as Schema from "effect/Schema";
import type { DesktopFileResult } from "./files.ts";
import type { DesktopTransport, DesktopTransportState } from "./RemoteDesktopSession.ts";

export interface AppleStreamView {
  streamRequest(json: string): Promise<string>;
}

export function appleTransport(status: RemoteDesktopStatus, preferStream: boolean) {
  return status.rtpFingerprint && (preferStream || !status.hostFingerprint) ? "rtp-v1" : undefined;
}

const decodeStart = Schema.decodeSync(Schema.fromJsonString(RemoteDesktopStartInput));
const decodeTransfer = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({ result: Schema.Literals(["done", "failed", "none", "cancelled"]) }),
  ),
);
const decodeRestart = Schema.decodeSync(Schema.fromJsonString(RemoteDesktopRestartInput));

export function createAppleStream(
  view: AppleStreamView,
  options?: { hint: string; windows: boolean; audio: boolean; trackpad: boolean },
): DesktopTransport {
  async function request(value: object) {
    try {
      return await view.streamRequest(JSON.stringify(value));
    } catch {
      throw new RemoteDesktopError({ reason: "transport" });
    }
  }
  const transfer = async (command: object): Promise<DesktopFileResult> => {
    try {
      return decodeTransfer(await request(command)).result;
    } catch {
      return "failed";
    }
  };
  return {
    createOffer: async (pin, connectivity, trip) =>
      decodeStart(await request({ action: "offer", pin, connectivity, trip, ...options })),
    restart: async (connectivity, trip) =>
      decodeRestart(await request({ action: "restart", connectivity, trip })),
    acceptAnswer: async (answer) => {
      await request({ action: "answer", answer });
    },
    resize: () => {
      void request({ action: "fit" }).catch(() => undefined);
      return true;
    },
    setTrackpad: (trackpad) => {
      void request({ action: "trackpad", trackpad }).catch(() => undefined);
    },
    clipboard: async (direction) =>
      (await transfer({ action: "clipboard", receive: direction === "receive" })) === "done",
    sendFile: (_progress, _file, photos) => transfer({ action: "sendFile", photos }),
    receiveFile: () => transfer({ action: "receiveFile" }),
    toggleKeyboard: async () => {
      await request({ action: "keyboard" });
    },
    hideKeyboard: () => {
      void request({ action: "keyboard", shown: false }).catch(() => undefined);
    },
    measure: () => {
      void request({ action: "path" }).catch(() => undefined);
    },
    close: async () => {
      await request({ action: "close" });
    },
  };
}

export function appleStreamEvent(value: string): DesktopTransportState {
  const [name, trip] = value.split(":", 2);
  switch (name) {
    case "direct":
    case "relayed":
      return { state: "path", path: name, ...(trip ? { trip: Math.max(1, Number(trip)) } : {}) };
    case "connected":
    case "stopRequested":
    case "paused":
    case "needsRestart":
    case "recovered":
      return { state: name };
    default:
      return { state: "closed" };
  }
}
