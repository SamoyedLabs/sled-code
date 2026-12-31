import { createBrowserDesktopTransport } from "@t3tools/client-runtime/remote-desktop/browser";
import { bindDesktopFiles } from "@t3tools/client-runtime/remote-desktop/files";
import { RemoteDesktopStartInput } from "@t3tools/contracts/remoteDesktop";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { render } from "../../test/render";

const decodeOffer = Schema.decodeSync(RemoteDesktopStartInput);

// The two peers run on this machine. CI may have no mDNS responder for Chromium's host candidates.
const loopback = (sdp: string) =>
  sdp.replace(/ [a-f0-9-]+\.local (?=\d+ typ host)/g, " 127.0.0.1 ");

it.each([false, true])(
  "pins and releases a desktop receiver with audio requested %s",
  async (playAudio) => {
    await using screen = await render(<video tabIndex={0} style={{ width: 320, height: 320 }} />, {
      router: false,
    });
    const video = screen.container.querySelector("video")!;
    const algorithm = { name: "ECDSA", namedCurve: "P-256" };
    const certificate = await RTCPeerConnection.generateCertificate(algorithm);
    const digest = certificate
      .getFingerprints()
      .find((item) => item.algorithm === "sha-256")!.value!;
    const pin = btoa(
      String.fromCharCode(...digest.split(":").map((byte) => Number.parseInt(byte, 16))),
    )
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    const host = new RTCPeerConnection({ certificates: [certificate] });
    const channel = host.createDataChannel("sled-input-v1", { negotiated: true, id: 0 });
    const open = Promise.withResolvers<void>();
    channel.onopen = () => open.resolve();
    const released = Promise.withResolvers<void>();
    const messages: string[] = [];
    channel.onmessage = ({ data }) => {
      if (data === "release") released.resolve();
      else messages.push(data);
    };
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext("2d")!;
    const source = canvas.captureStream(30);
    const track = source.getVideoTracks()[0]!;
    host.addTrack(track, source);
    const audio = new AudioContext();
    const silent = audio.createMediaStreamDestination().stream;
    host.addTrack(silent.getAudioTracks()[0]!, silent);
    // Hosts keep sending a still screen, so losing one startup frame never strands a viewer.
    const paint = setInterval(() => {
      context.fillStyle = "#ff0000";
      context.fillRect(0, 0, 320, 180);
    }, 50);
    const hostFiles = new AbortController();
    const received: ArrayBuffer[] = [];
    let offered: { name: string; bytes: ArrayBuffer } | null = null;
    bindDesktopFiles(
      host.createDataChannel("sled-files-v1", { negotiated: true, id: 4 }),
      hostFiles.signal,
      {
        accept: (name) =>
          name === "notes.txt"
            ? { write: (chunk) => void received.push(chunk), finish: () => {}, abort: () => {} }
            : null,
        provide: async () =>
          offered && {
            name: offered.name,
            size: offered.bytes.byteLength,
            read: async (offset, length) => offered!.bytes.slice(offset, offset + length),
          },
      },
    );
    const connected = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    let path: string | undefined;
    let localText = "hello\n😀";
    const transport = createBrowserDesktopTransport(
      video,
      (event) => {
        if (event.state === "path") path = event.path;
        if (event.state === "connected") connected.resolve();
        if (event.state === "closed") closed.resolve();
      },
      {
        audio: playAudio,
        board: {
          readText: async () => localText,
          writeText: async (text) => {
            localText = text;
          },
        },
      },
    );
    try {
      const offer = decodeOffer(await transport.createOffer(pin));
      expect(transport.sendText?.("before pinning")).toBe(false);
      const answerOffer = async (sdp: string) => {
        await host.setRemoteDescription({ type: "offer", sdp: loopback(sdp) });
        await host.setLocalDescription(await host.createAnswer());
        if (
          host.iceGatheringState !== "complete" ||
          !host.localDescription?.sdp.includes("a=candidate:")
        ) {
          await new Promise<void>((resolve) => {
            host.onicegatheringstatechange = () => {
              if (host.iceGatheringState === "complete") resolve();
            };
          });
        }
        return loopback(host.localDescription!.sdp);
      };
      const answer = {
        sessionId: "10000000-0000-4000-8000-000000000001",
        hostFingerprint: pin,
        clientNonce: offer.clientNonce,
        expiresAt: 30_000,
        answer: await answerOffer(offer.offer),
      };
      await expect(
        transport.acceptAnswer({
          ...answer,
          answer: answer.answer.replace(
            /a=fingerprint:sha-256 .+/g,
            "a=fingerprint:sha-256 " + Array(32).fill("00").join(":"),
          ),
        }),
      ).rejects.toMatchObject({ reason: "identity_mismatch" });
      expect(video.srcObject).toBeNull();
      await transport.acceptAnswer(answer);
      await connected.promise;
      expect([video.videoWidth, video.videoHeight]).toEqual([320, 180]);
      const output = document.createElement("canvas").getContext("2d")!;
      output.drawImage(video, 0, 0);
      expect(output.getImageData(0, 0, 1, 1).data[0]).toBeGreaterThan(220);
      expect(path).toBe("direct");
      await open.promise;
      video.focus();
      const rect = video.getBoundingClientRect();
      for (const y of [10, 160]) {
        video.dispatchEvent(
          new PointerEvent("pointermove", {
            isPrimary: true,
            clientX: rect.left + 80,
            clientY: rect.top + y,
          }),
        );
      }
      expect(transport.resize?.(800.4, 90)).toBe(true);
      video.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyA", shiftKey: true }));
      video.dispatchEvent(new KeyboardEvent("keydown", { code: "F5" }));
      expect(transport.sendText?.("x".repeat(257))).toBe(false);
      expect(transport.sendText?.("\ud800")).toBe(false);
      expect(transport.sendText?.("x".repeat(15) + "😀中é")).toBe(true);
      video.blur();
      await released.promise;
      expect(messages.map((message) => JSON.parse(message))).toEqual([
        { pointer: { _0: "move", x: 0.25, y: 0.5 } },
        { resize: { width: 800, height: 200 } },
        { key: { hidUsage: 4, down: true, modifiers: 1 << 17 } },
        { key: { hidUsage: 62, down: true, modifiers: 0 } },
        { text: { _0: "x".repeat(15) } },
        { text: { _0: "😀中é" } },
      ]);
      const content = crypto.getRandomValues(new Uint8Array(50_000));
      const progress: number[] = [];
      const sent = await transport.sendFile?.(
        (fraction) => progress.push(fraction),
        new File([content], "notes.txt"),
      );
      expect(sent).toBe("done");
      expect(new Uint8Array(await new Blob(received).arrayBuffer())).toEqual(content);
      expect(progress.at(-1)).toBeGreaterThan(0);
      expect(await transport.sendFile?.(() => {}, new File([content], "refused.txt"))).toBe(
        "failed",
      );
      expect(await transport.receiveFile?.(() => {})).toBe("none");
      offered = { name: "../report.pdf", bytes: content.buffer };
      const saved = Promise.withResolvers<HTMLAnchorElement>();
      const onSave = (event: MouseEvent) => {
        if (!(event.target instanceof HTMLAnchorElement)) return;
        event.preventDefault();
        saved.resolve(event.target);
      };
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        this.addEventListener("click", onSave);
        click.call(this);
      };
      try {
        expect(await transport.receiveFile?.(() => {})).toBe("done");
      } finally {
        HTMLAnchorElement.prototype.click = click;
      }
      const link = await saved.promise;
      expect(link.download).toBe("__report.pdf");
      expect(new Uint8Array(await (await fetch(link.href)).arrayBuffer())).toEqual(content);
      let body = "";
      channel.onmessage = ({ data }) => {
        const prefix = data.slice(0, 14);
        body = data.slice(14);
        channel.send("clip:invalid!:data:unsolicited");
        channel.send(prefix + (body === "get" ? "data:remote:中\n" : "ok"));
      };
      expect(await transport.clipboard?.("send")).toBe(true);
      expect(body).toBe("put:hello\n😀");
      expect(localText).toBe("hello\n😀");
      expect(await transport.clipboard?.("receive")).toBe(true);
      expect(body).toBe("get");
      expect(localText).toBe("remote:中\n");
      channel.onmessage = ({ data }) => channel.send(data.slice(0, 14) + "denied");
      expect(await transport.clipboard?.("receive")).toBe(false);
      expect(localText).toBe("remote:中\n");
      const originalStream = video.srcObject;
      expect(originalStream instanceof MediaStream && originalStream.getAudioTracks().length).toBe(
        Number(playAudio),
      );
      const restart = await transport.restart({
        iceServers: [],
        expiresAt: 3600000,
        relayAvailable: false,
        relayOnly: false,
      });
      expect(restart.sessionId).toBe(answer.sessionId);
      expect(restart.offer.match(/^a=ice-ufrag:.+/m)?.[0]).not.toBe(
        offer.offer.match(/^a=ice-ufrag:.+/m)?.[0],
      );
      await transport.acceptAnswer({ ...answer, answer: await answerOffer(restart.offer) });
      expect(video.srcObject).toBe(originalStream);
      channel.onmessage = () => channel.close();
      expect(await transport.clipboard?.("receive")).toBe(false);
      await closed.promise;
      expect(transport.sendText?.("after channel closed")).toBe(false);
    } finally {
      clearInterval(paint);
      hostFiles.abort();
      await transport.close();
      host.close();
      track.stop();
      for (const t of silent.getTracks()) t.stop();
      await audio.close();
    }
    expect(video.srcObject).toBeNull();
  },
);
