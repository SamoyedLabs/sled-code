# Remote architecture

Each connection joins a client to one environment over HTTP and WebSocket. Direct access, Tailscale,
SSH, and T3 Connect change how the client reaches the server; they do not introduce a different
execution model.

## Identity is independent of the route

- An environment keeps its ID across restarts and endpoint changes. Repository identity can
  correlate clones across environments (preferring `upstream` for PR features, grouping forks by
  `origin`), but work never silently crosses environments.
- [Environment ID initialization](../../apps/server/src/environment/ServerEnvironment.ts) publishes
  atomically and retains repair state so concurrent initializers choose the same winner; do not
  sweep that recovery state as temp cleanup.
- **Routes are untrusted hints.** Only the connecting client can prove reachability. Never fall back
  to loopback when a shareable endpoint is unavailable (loopback names the client's own machine).
  Verify a direct or learned route answers as the expected environment before sending credentials,
  and never let a token paired over HTTPS downgrade to plain HTTP.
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
- Pull request routing trust covers the saved route set: adding or changing a route revokes trust;
  reordering does not.

## Peer links

A [peer link](../../apps/server/src/peer/PeerLinks.ts) lets one environment's agents work in another
by signing in to the target's `/mcp` as an ordinary OAuth client (`t3code-peer-link`). The receiving
side lists and revokes it in Sharing & access like any other session, and owns its expiry/renewal.

- **Mode ceilings always narrow.** Forwarded calls carry the calling agent's modes in
  `T3-Mode-Limit`, which the receiving `/mcp` can only intersect downward with the link's approved
  access.
- **Non-full-access links are fenced by `linkOrigin`.** Threads launched by a peer link (and their
  derived forks, subagents, and spawned threads) carry an immutable `linkOrigin` stamp enforced in
  shared access rules ([`mcp/linkOrigin.ts`](../../apps/server/src/mcp/linkOrigin.ts)). Below full
  access, linked work can mutate only threads with the same origin, cannot touch projects, settings,
  scheduled tasks, or further links, and skips project setup scripts and worktree layout commands
  (in a project that declares a layout, a worktree launch or handoff for such a thread fails;
  restoring a missing folder brings back plain checkouts). Full-access links are not fenced because
  their agents already run as the receiving OS user. Being unfenced only answers who asked: a
  layout command still runs only with a person's approval of its text, and for an agent only from
  a thread in Full access, both checked in
  [`TaskFolders`](../../apps/server/src/workspace/TaskFolders.ts) at every run.
- **Namespace idempotency keys.** All callers on the linking side share one session on the receiving
  side, so idempotency keys must be hashed with the caller's namespace before forwarding.
- **Clients read linked threads as standard thread streams.**
  [`PeerThreadRelay`](../../apps/server/src/peer/PeerThreadRelay.ts) proxies the same stream format
  read-only so there is no second transcript schema to maintain.

## Hosted web is a client

The hosted web app stores its connection catalog in the browser and connects directly to each
environment without proxying traffic. A [hosted pairing URL](../../apps/web/src/hostedPairing.ts)
puts the backend target in the query and the pairing secret in the URL fragment so the secret never
reaches the hosted origin, then strips it from history.

## Desktop previews tunnel loopback

A desktop webview for a remote environment keeps `localhost` URLs and tunnels loopback connections
through `/api/preview/tunnel` on the environment's own origin:

- **Fixed SOCKS5 proxy, not PAC.** Chromium ignores PAC scripts for loopback hosts. Use a fixed
  proxy that routes only loopback through the tunnel (excluding link-local addresses) and never
  falls back directly—a failed or disabled tunnel must error rather than silently load the
  reviewer's own localhost.
- **Media tickets and local-owner check.** Desktop main holds no environment credentials, so the
  renderer supplies a media ticket per connection (also tracking route switches). Because Chromium
  cannot authenticate to SOCKS5 and a forwarded port is a plain local port, on Linux and macOS both
  listeners serve only connections the system attributes to the current OS user (`/proc/net/tcp`
  on Linux, `lsof` on macOS), and a connection whose owner cannot be read is refused. On Windows
  the listeners do not check the owner.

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

## Access and process ownership are separate

- Tailscale supplies an endpoint for normal pairing; auth remains the environment's responsibility.
- [SSH cleanup](../../packages/ssh/src/tunnel.ts) stops a remote server only if the launcher started
  it; a server discovered already running must survive client disconnect.
- Remote servers outlive client releases. Clients negotiate features via advertised capabilities
  rather than assuming version parity. Process replacement uses the
  [update protocol](./07_server-updates.md).
