# Remote environments

Verify environment identity before sending credentials. Routes and repository matches are hints.
Never downgrade HTTPS or fall back to loopback. Changing the route set revokes PR routing trust.
Reordering preserves it. Keep [identity repair state](../../apps/server/src/environment/ServerEnvironment.ts)
across competing initializers.

- **Local HTTPS is checked by key, not by name.** No authority signs for a private address, so the
  server keeps its own [certificate](../../apps/server/src/localCertificate.ts) and answers HTTPS and
  plain HTTP on [one port](../../apps/server/src/localTls.ts). Pairing links (`cert`) and
  `directEndpoints` carry the key's fingerprint. Only clients with the `CertificatePinning`
  capability (the iPhone app) use it; browsers cannot, so they stay on plain HTTP.
- Saved routes keep their `http:` address beside the fingerprint, and `routeConnectUrl` gives the
  address to use. Hand `routeHttpBaseUrl` to anything outside the app: it does not know the key.
- A report over plain HTTP may add the first fingerprint but never change or remove one. That takes a
  report over HTTPS or Sled Connect, or a new pairing link.
- On iOS every request goes through
  [`SledHostTrust`](../../apps/mobile-nitro/Packages/SledHostTrust/Sources/SledHostTrust.swift).
  A `URLSession` without it refuses these hosts, and `AVPlayer` never asks, so media goes through
  `PinnedMedia`.

## Peer links

- [Peer calls](../../apps/server/src/peer/PeerLinks.ts) intersect `T3-Mode-Limit` with the target's grant.
  Namespace retry keys by caller because callers share one target session.
- Below Full access, preserve [linkOrigin](../../apps/server/src/mcp/linkOrigin.ts) through forks,
  children and spawns. Only same-origin threads may be changed. No project, settings, schedule
  or link changes. Skip setup and layout commands. Refuse launches requiring a layout.
  Even Full access needs [layout approval](04_environment-auth.md#non-standard-principals).
- Keep thread relay read-only. Only Full access can mint client pairing on the target.
  Enforce it there. Keep pairing human-triggered and check every delegated scope for new links.

## Route traps

- Hosted pairing keeps the secret in the fragment and strips it from history.
- Chromium ignores PAC for loopback. Remote previews need fixed SOCKS5, renderer-issued media
  tickets per connection and no direct fallback. Tunnel loopback only, never link-local.
  Both listeners must verify the local OS user on Linux and macOS. Windows lacks that check.
- [SSH cleanup](../../packages/ssh/src/tunnel.ts) stops only servers it launched.
  Negotiate capabilities across versions. See [updates](07_server-updates.md).

## Sled Stream waits at the computer, not in the network

Sled Stream shows and controls a computer over WebRTC. The
[viewer](../../packages/client-runtime/src/remoteDesktop/RemoteDesktopSession.ts) signals through the
environment's authenticated connection and pins the certificate it learns there, so relays and ICE
servers stay untrusted. The engines are native and separate for Windows and Mac.

- **The link paces the pictures.** On a slow link, a picture that queues in a router delays every
  click after it by seconds, and WebRTC's own control notices too late. Hosts therefore hold a
  picture back until the link has carried the last one, send only the newest, and let pictures get
  blurrier before they get rarer. The resolution never follows the link: scaled text is unreadable,
  and a new size costs a full picture.
- **The same rules live in several languages.** Pacing is in
  [`pace.h`](../../native/sled-stream/windows/engine/pace.h) and
  [`rate.h`](../../native/sled-stream/windows/engine/rate.h) for Windows, and in
  [`SledStream`](../../native/sled-stream/Sources/SledStream) for Mac hosts. Files are sent by
  [`files.ts`](../../packages/client-runtime/src/remoteDesktop/files.ts) (web viewers and Windows
  hosts), [`DesktopFiles.swift`](../../native/remote-desktop/Sources/T3RemoteHost/DesktopFiles.swift)
  (Mac hosts) and
  [`DesktopFileChannel.swift`](../../apps/mobile/modules/t3-remote-desktop/ios/Stream/DesktopFileChannel.swift)
  (iPhone and iPad). Change them together.
- **Files bring their own window.** A data channel fills every queue on the way, which holds up
  typing, and then needs many seconds to recover from what a full queue drops. The receiver confirms
  every piece, and the sender keeps only as much underway as the link carries in a round trip.
- **Windows gives windowless processes slow timers.** Since Windows 11, a 1 ms wait takes 15.6 ms in
  the engine unless it opts out of both power throttling states in a single call (a second call
  replaces the first). WebRTC then silently drops most of its speed probes, and the picture stays
  far below what the link could carry.
- **The TURN relay stays optional.** Linked computers get one-hour logins from the
  [Connect Worker](../../infra/sled-connect/src/turn.ts), which alone holds the provider's key. Most
  sessions never use them, so a session waits at most a second for its login, and a provider that is
  down neither blocks a new session nor ends a running one.
- **Whoever changes the monitors outlives the app.** Monitors and windows are put back by helper
  processes that act when their input closes, so a crash of the host restores them too. A lost viewer
  can't say goodbye, so sessions end when it stops renewing its lease.
