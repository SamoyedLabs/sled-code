import type { RemoteDesktopConnectivity } from "@t3tools/contracts/remoteDesktop";
export function configuration(connectivity?: RemoteDesktopConnectivity): RTCConfiguration {
  return {
    iceServers:
      connectivity?.iceServers.map((server) => ({ ...server, urls: [...server.urls] })) ?? [],
    iceTransportPolicy: connectivity?.relayOnly ? "relay" : "all",
    bundlePolicy: "max-bundle",
  };
}

// RTP hosts pin the DTLS certificate itself. The legacy byte tunnel uses a different, inner TLS identity.
export function desktopFingerprint(sdp: string) {
  const lines = sdp.split(/\r?\n/).filter((line) => /^a=fingerprint:/i.test(line));
  const match = /^a=fingerprint:sha-256 ((?:[0-9a-f]{2}:){31}[0-9a-f]{2})$/i.exec(lines[0] ?? "");
  if (!match?.[1] || lines.some((line) => line !== lines[0])) return undefined;
  const bytes = match[1].split(":").map((value) => Number.parseInt(value, 16));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/**
 * The kind of address a description needs before it goes out. Waiting for "complete" takes seconds
 * when one network, such as a VPN, can't reach the STUN server.
 *
 * Without internet no lookup answers, so once it had time to a local address will do. A relay can
 * be the only way through and is worth the full wait.
 */
export function neededCandidate({ iceServers = [] }: RTCConfiguration) {
  const urls = iceServers.flatMap((server) => server.urls);
  if (urls.some((url) => url.startsWith("turn"))) return "relay";
  return urls.length ? "srflx" : "host";
}

/**
 * With the same public address, both are behind one router, and a host can answer right away. Should they not reach each
 * other there, the relay in the viewer's offer is enough, so a viewer never cuts its own wait short.
 */
const sharesRouter = ({ localDescription, remoteDescription }: RTCPeerConnection) =>
  localDescription?.type === "answer" &&
  [...localDescription.sdp.matchAll(/^a=candidate:(?:\S+ ){4}(\S+) \d+ typ srflx/gm)].some(
    ([, address]) => remoteDescription?.sdp.includes(` ${address} `),
  );

/** A viewer's relay reaches any host with a public address, so that host needs none of its own. */
const reachable = ({ localDescription, remoteDescription }: RTCPeerConnection) =>
  localDescription?.type === "answer" &&
  localDescription.sdp.includes(" typ srflx") &&
  remoteDescription?.sdp.includes(" typ relay");

/**
 * Signaling sends one description per exchange. `settle` is how long to collect the remaining
 * addresses once the needed one is in: TCP ones take 100 ms, and only a host has to list those.
 * `trip` is how long the network takes to answer, which can be most of a second on a plane.
 * Closing a peer can interrupt gathering.
 */
export async function gatherDescription(
  peer: RTCPeerConnection,
  signal: AbortSignal,
  description: RTCSessionDescriptionInit,
  needed: ReturnType<typeof neededCandidate>,
  settle: number,
  trip = 0,
) {
  await peer.setLocalDescription(description);
  // During a restart the previous generation can still report "complete".
  const gathered = () =>
    peer.iceGatheringState === "complete" &&
    /^a=candidate:/m.test(peer.localDescription?.sdp ?? "");
  if (!gathered()) {
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        clearTimeout(settled);
        clearTimeout(impatient);
        signal.removeEventListener("abort", finish);
        peer.removeEventListener("icegatheringstatechange", changed);
        peer.removeEventListener("icecandidate", changed);
        if (signal.aborted) reject(new DOMException("ICE gathering stopped", "AbortError"));
        else resolve();
      };
      let settled: ReturnType<typeof setTimeout> | undefined;
      const changed = (event?: Event) => {
        // A restart during a search leaves "complete" standing while the new one runs, so an address doesn't mean the end.
        const ended = event?.type !== "icecandidate" && gathered();
        if (ended || sharesRouter(peer)) finish();
        else if (peer.localDescription?.sdp.includes(` typ ${needed}`) || reachable(peer))
          // oxlint-disable-next-line effecttsgo/global-timers -- Same as the deadline below.
          settled ??= setTimeout(finish, settle);
      };
      // oxlint-disable-next-line effecttsgo/global-timers -- The peer owns its ICE deadline outside an Effect runtime.
      const timer = setTimeout(finish, 5_000);
      // oxlint-disable-next-line effecttsgo/global-timers -- Same as the deadline above.
      const impatient = setTimeout(
        () => {
          if (needed === "srflx") needed = "host";
          changed();
        },
        1_000 + 2 * trip,
      );
      peer.addEventListener("icegatheringstatechange", changed);
      peer.addEventListener("icecandidate", changed);
      signal.addEventListener("abort", finish);
      if (signal.aborted) finish();
    });
  }
  const sdp = peer.localDescription?.sdp;
  if (!sdp || signal.aborted || !/^a=candidate:/m.test(sdp))
    throw new DOMException("ICE gathering stopped", "AbortError");
  return sdp;
}
