import { bindWindowsFiles, type WindowsFileOperation } from "./WindowsFileChannel.ts";
import { sendDesktopDetails } from "./WindowsDetails.ts";
import { repeatStillFrames } from "./WindowsRepeats.ts";
import {
  configuration,
  desktopFingerprint,
  gatherDescription,
  neededCandidate,
} from "@t3tools/client-runtime/remote-desktop/rtc";
import type { RemoteDesktopNativeCommand } from "@t3tools/contracts/remoteDesktop";
export type Offer = Extract<RemoteDesktopNativeCommand, { type: "start" | "restart" }>;

export async function createWindowsIdentity() {
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  const certificate = await RTCPeerConnection.generateCertificate(algorithm);
  const hash = certificate.getFingerprints().find((d) => d.algorithm === "sha-256")?.value;
  const pin = hash && desktopFingerprint("a=fingerprint:sha-256 " + hash);
  if (!pin) throw new DOMException("Missing host certificate");
  return { certificate, pin };
}

// Hardware H.264 encoders refuse frames wider than 3840, and software manages a few a second.
const qualities = {
  sharp: {
    bitrate: 40_000_000,
    fps: 60,
    preference: "maintain-resolution",
    longestSide: 3840,
  },
  smooth: {
    bitrate: 60_000_000,
    fps: 120,
    preference: "maintain-framerate",
    longestSide: 3840,
  },
  saver: {
    bitrate: 2_500_000,
    fps: 30,
    preference: "maintain-resolution",
    longestSide: 1600,
  },
} as const;

export class WindowsPeer {
  private readonly controller = new AbortController();
  private readonly connection: RTCPeerConnection;
  private readonly details?: RTCDataChannel;
  private readonly channel: RTCDataChannel;
  private sender: RTCRtpSender | undefined;
  private audioSender: RTCRtpSender | undefined;
  private capture: MediaStream | undefined;
  private readonly identity: Awaited<ReturnType<typeof createWindowsIdentity>>;
  private readonly start: Extract<Offer, { type: "start" }>;
  private readonly callbacks: {
    audioEnabled?: boolean;
    capture: (audio: boolean) => Promise<MediaStream>;
    input: (data: string) => void;
    file: WindowsFileOperation;
    /** `lost` means the network dropped, not that the viewer closed the connection. */
    failed: (lost?: boolean) => void;
  };
  constructor(
    identity: WindowsPeer["identity"],
    start: WindowsPeer["start"],
    callbacks: WindowsPeer["callbacks"],
  ) {
    this.identity = identity;
    this.start = start;
    this.callbacks = callbacks;
    const peer = new RTCPeerConnection({
      ...configuration(start.connectivity),
      certificates: [identity.certificate],
    });
    this.connection = peer;
    const channel = peer.createDataChannel("sled-input-v1", {
      negotiated: true,
      id: 0,
      ordered: true,
    });
    if (start.files)
      bindWindowsFiles(
        peer.createDataChannel("sled-files-v1", { negotiated: true, id: 4, ordered: true }),
        this.controller.signal,
        callbacks.file,
      );
    if (start.details && start.quality !== "saver")
      this.details = peer.createDataChannel("sled-detail-v1", {
        negotiated: true,
        id: 2,
        ordered: true,
      });
    this.channel = channel;
    channel.onmessage = ({ data }) => {
      if (
        this.capture &&
        peer.connectionState === "connected" &&
        typeof data === "string" &&
        (data.length <= 512 || (data.length <= 8210 && data.startsWith("clip:")))
      )
        callbacks.input(data);
    };
    channel.onclose = () => this.fail();
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "connected" && !this.capture) void this.beginCapture();
      if (peer.connectionState === "disconnected") callbacks.input("release");
      if (peer.connectionState === "failed" || peer.connectionState === "closed")
        this.fail(peer.connectionState === "failed");
    };
  }
  replyClipboard(data: string) {
    if (
      this.capture &&
      this.connection.connectionState === "connected" &&
      this.channel.readyState === "open" &&
      this.channel.bufferedAmount < 65536
    ) {
      try {
        this.channel.send(data);
      } catch {
        this.fail();
      }
    }
  }
  private fail(lost = false) {
    if (this.controller.signal.aborted) return;
    this.close();
    this.callbacks.failed(lost);
  }
  private async beginCapture() {
    const sender = this.sender;
    if (!sender) return;
    this.sender = undefined;
    try {
      const stream = await this.callbacks.capture(!!this.audioSender);
      if (this.controller.signal.aborted) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      this.capture = stream;
      const track = stream.getVideoTracks()[0];
      if (!track) {
        this.fail();
        return;
      }
      const quality = qualities[this.start.quality ?? "sharp"];
      track.onended = () => this.fail();
      // Holds the latest frame. Until the first one, the track reports the primary display's size.
      const screen = new OffscreenCanvas(0, 0);
      const tune = async () => {
        const parameters = sender.getParameters();
        parameters.degradationPreference = quality.preference;
        for (const encoding of parameters.encodings) {
          encoding.maxBitrate = quality.bitrate;
          encoding.maxFramerate = Math.min(
            quality.fps,
            this.start.display?.refreshHz ?? quality.fps,
          );
          encoding.scaleResolutionDownBy = Math.max(
            1,
            Math.max(screen.width, screen.height) / quality.longestSide,
          );
        }
        await sender.setParameters(parameters);
      };
      const details =
        this.details && sendDesktopDetails(this.details, screen, this.controller.signal);
      const video = repeatStillFrames(track, screen, this.controller.signal, (resized) => {
        if (resized) void tune().catch(() => {});
        details?.();
      });
      // "detail" makes the viewer hold back a change that follows a still screen for up to a second.
      video.contentHint = "motion";
      await sender.replaceTrack(video);
      if (this.controller.signal.aborted) return;
      const audio = stream.getAudioTracks()[0];
      if (audio && this.audioSender && !this.controller.signal.aborted) {
        audio.contentHint = "music";
        await this.audioSender.replaceTrack(audio);
      }
    } catch {
      this.fail();
    }
  }
  async answer(command: Offer) {
    if (
      command.sessionId !== this.start.sessionId ||
      command.clientNonce !== this.start.clientNonce ||
      command.hostFingerprint !== this.identity.pin ||
      desktopFingerprint(command.offer) !== this.start.clientFingerprint
    )
      throw new DOMException("Identity mismatch");
    const peer = this.connection;
    if (command.type === "restart")
      peer.setConfiguration({ ...peer.getConfiguration(), ...configuration(command.connectivity) });
    // A still screen sends too little for the bandwidth estimate to rise, so start above the default.
    const startKbps = Math.min(8000, qualities[this.start.quality ?? "sharp"].bitrate / 1000);
    const sdp = command.offer.replace(
      /^a=fmtp:\d+ .*packetization-mode=.*$/gm,
      `$&;x-google-start-bitrate=${startKbps}`,
    );
    await peer.setRemoteDescription({ type: "offer", sdp });
    if (desktopFingerprint(peer.remoteDescription?.sdp ?? "") !== this.start.clientFingerprint)
      throw new DOMException("Identity mismatch");
    const transceivers = peer.getTransceivers();
    const video = transceivers[0];
    const audio = transceivers[1];
    if (
      transceivers.length > 2 ||
      video?.receiver.track.kind !== "video" ||
      (audio && audio.receiver.track.kind !== "audio")
    )
      throw new DOMException("Missing desktop video");
    if (audio) {
      if (
        command.type === "start" &&
        this.callbacks.audioEnabled &&
        !command.source?.startsWith("window:")
      )
        this.audioSender = audio.sender;
      audio.direction = this.audioSender === audio.sender ? "sendonly" : "inactive";
    }
    video.direction = "sendonly";
    if (command.type === "start") this.sender = video.sender;
    const answer = await gatherDescription(
      peer,
      this.controller.signal,
      await peer.createAnswer(),
      neededCandidate(peer.getConfiguration()),
      150,
    );
    if (desktopFingerprint(answer) !== this.identity.pin)
      throw new DOMException("Host identity changed");
    // Every frame is sent from an sRGB canvas, which Chromium encodes as BT.709. The iOS viewer
    // cannot read that from the video itself.
    return answer + "a=x-sled-matrix:bt709\r\n";
  }
  close() {
    this.controller.abort();
    this.connection.close();
    for (const track of this.capture?.getTracks() ?? []) track.stop();
    this.capture = undefined;
  }
}
