// oxlint-disable effecttsgo/global-timers -- A download link outlives the click that starts it, outside an Effect runtime.
import { RemoteDesktopError, type RemoteDesktopQuality } from "@t3tools/contracts/remoteDesktop";
import { bindDesktopDetails } from "./details.ts";
import { bindClipboard } from "./clipboard.ts";
import { bindDesktopInput } from "./input.ts";
import { bindDesktopFiles, safeFileName, type DesktopFileSink } from "./files.ts";
import type { DesktopTransport, DesktopTransportState } from "./RemoteDesktopSession.ts";

import { configuration, desktopFingerprint, gatherDescription, neededCandidate } from "./rtc.ts";

function fingerprint(sdp: string) {
  const pin = desktopFingerprint(sdp);
  if (!pin) throw new RemoteDesktopError({ reason: "identity_mismatch" });
  return pin;
}

async function gather(
  peer: RTCPeerConnection,
  signal: AbortSignal,
  restart: boolean,
  trip?: number,
) {
  try {
    const offer = await peer.createOffer({ iceRestart: restart });
    // Opus is mono in both directions unless the receiver asks for stereo.
    const sdp = offer.sdp?.replace(
      /^a=fmtp:\d+ (?!.*\bstereo=1).*useinbandfec=1.*$/gm,
      "$&;stereo=1",
    );
    return await gatherDescription(
      peer,
      signal,
      { type: "offer", ...(sdp ? { sdp } : {}) },
      neededCandidate(peer.getConfiguration()),
      20,
      trip,
    );
  } catch {
    throw new RemoteDesktopError({ reason: "transport" });
  }
}

// The browser exposes no refresh rate, so time a few frames. Hidden pages get none.
function measureRefreshHz(window: Window) {
  return new Promise<number | undefined>((resolve) => {
    const times: number[] = [];
    const timer = window.setTimeout(() => resolve(undefined), 500);
    const step = (now: number) => {
      if (times.push(now) < 6) {
        window.requestAnimationFrame(step);
        return;
      }
      window.clearTimeout(timer);
      // The median ignores a late frame, so few are enough and connecting stays quick.
      const gaps = times.slice(1).map((time, index) => time - times[index]!);
      const hz = 1000 / gaps.sort((a, b) => a - b)[2]!;
      resolve([240, 165, 144, 120, 90, 75].find((rate) => hz > rate * 0.95) ?? 60);
    };
    window.requestAnimationFrame(step);
  });
}

// Timing takes 100 ms, so later connections use the last result. Each one also times again,
// because the window can move to another screen.
const refreshRates = new WeakMap<Window, number>();
async function refreshRate(window: Window) {
  const last = refreshRates.get(window);
  const next = measureRefreshHz(window).then((hz) => {
    if (hz) refreshRates.set(window, hz);
    return hz ?? 60;
  });
  return last ?? next;
}

/**
 * Tells the computer how much later than usual pictures arrive, so that it lets a queue in the
 * network empty before it sends more. The two clocks are not the same, so only changes count.
 */
function reportDelay(video: HTMLVideoElement, channel: RTCDataChannel, signal: AbortSignal) {
  let shortest = [Infinity, Infinity];
  let since = 0;
  let last = 0;
  const step = (now: number, { receiveTime, rtpTimestamp }: VideoFrameCallbackMetadata) => {
    if (signal.aborted) return;
    video.requestVideoFrameCallback(step);
    if (receiveTime === undefined || rtpTimestamp === undefined) return;
    const way = receiveTime - rtpTimestamp / 90;
    if (now - since > 5_000) {
      shortest = [way, shortest[0]!];
      since = now;
    }
    shortest[0] = Math.min(shortest[0]!, way);
    if (now - last < 100 || channel.readyState !== "open") return;
    last = now;
    const late = way - Math.min(...shortest);
    channel.send(`${Math.round(late)} ${Math.round(performance.now() - receiveTime)}`);
  };
  video.requestVideoFrameCallback(step);
}

function downloadSink(document: Document, name: string): DesktopFileSink {
  let blob = new Blob();
  let parts: ArrayBuffer[] = [];
  let size = 0;
  // Folding chunks into a blob lets the browser move a large file out of memory.
  const fold = () => {
    blob = new Blob([blob, ...parts]);
    parts = [];
    size = 0;
  };
  return {
    write(chunk) {
      parts.push(chunk);
      size += chunk.byteLength;
      if (size >= 8 * 1024 * 1024) fold();
    },
    finish() {
      fold();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    abort() {
      parts = [];
      blob = new Blob();
    },
  };
}

export function createBrowserDesktopTransport(
  video: HTMLVideoElement,
  emit: (event: DesktopTransportState) => void,
  options: {
    overlay?: HTMLCanvasElement | null;
    board?: Pick<Clipboard, "readText" | "writeText">;
    audio?: boolean;
    quality?: RemoteDesktopQuality;
  } = {},
): DesktopTransport {
  const controller = new AbortController();
  const { signal } = controller;
  const view = video.ownerDocument.defaultView ?? window;
  const refreshHz = options.quality === "saver" ? 60 : refreshRate(view);
  // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- WebRTC runs in the browser outside an Effect runtime.
  const clientNonce = crypto.randomUUID();
  let peer: RTCPeerConnection | undefined;
  let pin: string;
  let sessionId: string | undefined;
  let frame: number | undefined;
  let stream: MediaStream | undefined;
  let presented = false;
  let ready = false;
  let clipboard: ReturnType<typeof bindClipboard> | undefined;
  let insert: ReturnType<typeof bindDesktopInput> | undefined;
  let measure = () => {};
  // Only the window the person is working in may use the clipboard, and that can be a pop-out.
  const clipboardOf = () => (video.ownerDocument.defaultView ?? window).navigator.clipboard;
  const board = {
    readText: async () => clipboardOf().readText(),
    writeText: async (text: string) => clipboardOf().writeText(text),
  };
  let channel: RTCDataChannel | undefined;
  let files: ReturnType<typeof bindDesktopFiles> | undefined;
  const checkReady = () => {
    if (
      ready ||
      signal.aborted ||
      !presented ||
      channel?.readyState !== "open" ||
      peer?.connectionState !== "connected"
    )
      return;
    ready = true;
    emit({ state: "connected" });
  };

  return {
    clipboard: async (direction) => clipboard?.exchange(direction) ?? false,
    measure: () => measure(),
    sendText: (text) => insert?.(text) ?? false,
    resize(width, height) {
      if (!ready || channel?.readyState !== "open" || channel.bufferedAmount > 4096) return false;
      const points = (size: number) => Math.max(200, Math.min(7680, Math.round(size)));
      channel.send(JSON.stringify({ resize: { width: points(width), height: points(height) } }));
      return true;
    },
    async sendFile(progress, file) {
      if (!ready || !files || !file) return "failed";
      return files.send(
        {
          name: file.name,
          size: file.size,
          read: (offset, length) => file.slice(offset, offset + length).arrayBuffer(),
        },
        progress,
      );
    },
    receiveFile: async (progress) => (ready && files?.request(progress)) || "failed",
    async createOffer(hostFingerprint, connectivity, trip) {
      if (signal.aborted || peer) throw new RemoteDesktopError({ reason: "transport" });
      pin = hostFingerprint;
      const connection = new RTCPeerConnection(configuration(connectivity));
      peer = connection;
      const receiver = connection.addTransceiver("video", { direction: "recvonly" });
      // Chromium lists VP8 first, which a Windows host can only encode in software.
      const codecs = RTCRtpReceiver.getCapabilities("video")?.codecs ?? [];
      const isH264 = (codec: RTCRtpCodec) => codec.mimeType.toLowerCase() === "video/h264";
      if (codecs.some(isH264))
        receiver.setCodecPreferences([
          ...codecs.filter(isH264),
          ...codecs.filter((codec) => !isH264(codec)),
        ]);
      if (options.audio) connection.addTransceiver("audio", { direction: "recvonly" });
      const input = connection.createDataChannel("sled-input-v1", {
        negotiated: true,
        id: 0,
        ordered: true,
      });
      if (options.overlay)
        bindDesktopDetails(
          connection.createDataChannel("sled-detail-v1", {
            negotiated: true,
            id: 2,
            ordered: true,
          }),
          options.overlay,
          signal,
        );
      files = bindDesktopFiles(
        connection.createDataChannel("sled-files-v1", { negotiated: true, id: 4, ordered: true }),
        signal,
        {
          accept: (name, _size, requested) => {
            const safe = requested && safeFileName(name);
            return safe ? downloadSink(video.ownerDocument, safe) : null;
          },
        },
      );
      reportDelay(
        video,
        connection.createDataChannel("sled-delay-v1", {
          negotiated: true,
          id: 6,
          ordered: false,
          maxRetransmits: 0,
        }),
        signal,
      );
      channel = input;
      input.addEventListener("open", checkReady, { signal });
      input.addEventListener("close", () => emit({ state: "closed" }), { signal });
      clipboard = bindClipboard(
        input,
        signal,
        () => ready && connection.connectionState === "connected",
        options.board ?? board,
      );
      insert = bindDesktopInput(
        video,
        input,
        signal,
        () => ready && input.readyState === "open" && connection.connectionState === "connected",
      );
      connection.addEventListener(
        "connectionstatechange",
        () => {
          switch (connection.connectionState) {
            case "failed":
            case "closed":
              emit({ state: "closed" });
              break;
            case "disconnected":
              clipboard?.cancel();
              if (ready) emit({ state: "needsRestart" });
              break;
            case "connected":
              if (ready) emit({ state: "recovered" });
              else checkReady();
              break;
          }
        },
        { signal },
      );
      const offer = await gather(connection, signal, false, trip);
      const dimension = (size: number) =>
        Math.max(320, Math.min(7680, Math.round((size * view.devicePixelRatio) / 2) * 2));
      return {
        transport: "rtp-v1",
        files: true,
        ...(options.overlay ? { details: true } : {}),
        display: {
          width: dimension(view.screen.width),
          height: dimension(view.screen.height),
          refreshHz: await refreshHz,
          scale: Math.max(0.25, Math.min(8, view.devicePixelRatio)),
        },
        clientNonce,
        clientFingerprint: fingerprint(offer),
        hostFingerprint,
        offer,
      };
    },
    async restart(connectivity, trip) {
      if (!peer || !sessionId) throw new RemoteDesktopError({ reason: "transport" });
      peer.setConfiguration(configuration(connectivity));
      return { sessionId, offer: await gather(peer, signal, true, trip) };
    },
    async acceptAnswer(answer) {
      const connection = peer;
      if (!connection || signal.aborted) throw new RemoteDesktopError({ reason: "transport" });
      if (
        answer.hostFingerprint !== pin ||
        fingerprint(answer.answer) !== pin ||
        answer.clientNonce !== clientNonce ||
        (sessionId && answer.sessionId !== sessionId)
      )
        throw new RemoteDesktopError({ reason: "identity_mismatch" });
      await connection.setRemoteDescription({ type: "answer", sdp: answer.answer });
      if (signal.aborted) return;
      if (fingerprint(connection.remoteDescription?.sdp ?? "") !== pin)
        throw new RemoteDesktopError({ reason: "identity_mismatch" });
      const receiver = connection
        .getTransceivers()
        .find(
          (t) => t.currentDirection === "recvonly" && t.receiver.track.kind === "video",
        )?.receiver;
      if (!receiver) throw new RemoteDesktopError({ reason: "transport" });
      if (sessionId) {
        if (ready && connection.connectionState === "connected") emit({ state: "recovered" });
        return;
      }
      sessionId = answer.sessionId;
      if (options.quality !== "saver" && "jitterBufferTarget" in receiver)
        receiver.jitterBufferTarget = 0;
      const ice = receiver.transport?.iceTransport;
      const reportPath = (trip?: number) => {
        const pair = ice?.getSelectedCandidatePair?.();
        if (!pair?.local || !pair.remote) return;
        const relayed = pair.local.type === "relay" || pair.remote.type === "relay";
        emit({ state: "path", path: relayed ? "relayed" : "direct", trip });
      };
      measure = () => {
        void connection.getStats(receiver.track).then(
          (report) => {
            for (const entry of report.values())
              if (
                entry.type === "candidate-pair" &&
                entry.nominated &&
                entry.currentRoundTripTime !== undefined
              )
                reportPath(Math.max(1, Math.round(entry.currentRoundTripTime * 1000)));
          },
          () => undefined,
        );
      };
      ice?.addEventListener("selectedcandidatepairchange", () => reportPath(), { signal });
      receiver.track.addEventListener("ended", () => emit({ state: "closed" }), { signal });
      stream = new MediaStream([receiver.track]);
      const audio =
        options.audio &&
        connection
          .getTransceivers()
          .find((t) => t.currentDirection === "recvonly" && t.receiver.track.kind === "audio")
          ?.receiver.track;
      if (audio) stream.addTrack(audio);
      video.muted = !audio;
      video.playsInline = true;
      video.srcObject = stream;
      frame = video.requestVideoFrameCallback(() => {
        if (signal.aborted) return;
        presented = true;
        reportPath();
        checkReady();
      });
      try {
        await video.play();
      } catch (error) {
        if (!audio || !(error instanceof DOMException) || error.name !== "NotAllowedError")
          throw error;
        video.muted = true;
        await video.play();
      }
    },
    async close() {
      controller.abort();
      if (frame !== undefined) video.cancelVideoFrameCallback(frame);
      if (stream && video.srcObject === stream) video.srcObject = null;
      peer?.close();
      peer = undefined;
    },
  };
}
