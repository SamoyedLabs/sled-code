# Remote access

On the host, [install and sign in to an agent](./install.md#providers) and keep the computer awake. Install the [mobile app](./install.md#mobile-app), use [app.t3.codes](https://app.t3.codes) or open T3 Code on another desktop.

## Sled Connect

Set up your personal relay below before enabling Sled Connect.

1. On the host, sign in under **Settings → Sharing & access** and enable **Sled Connect**. On a server run `t3 up` as your normal user, choose Sled Connect and follow the printed sign-in link on any device. Verify with `t3 status`.
2. Sign in to the same account on the other device. Check **Settings → Environments** for the host. If it fails, open [Details](./t3-connect-troubleshooting.md).
3. Keep the desktop app open or install the [background service](./background-service.md) for unattended use. On Windows and Linux with a system tray, **Settings → Labs → Keep running in tray** lets you close the last window.

### Add a machine without signing in on it

Run `t3 connect --for you@example.com` on the new host. **Verify the address first. Its owner can take control of this machine.** In your signed-in account menu → **T3 Connect**, compare the code with the terminal before choosing **Add machine**. Use `t3 connect request status` or `t3 connect request cancel`. Repeat if expired.

Rename a host in **Settings → Environments** or run `t3 environment name "Big Box"`.

### Approve new devices

By default any device signed into your account can connect. Enable **Require approval for new devices** in **Settings → Sharing & access**. Approve the code within ten minutes from an existing device or run `t3 auth connect-device approve <code>` on the host.

### Your own Cloudflare relay

Sled provides sign-in. Your Cloudflare account runs the relay, D1 database, and
machine tunnels. You do not need a Clerk account or T3 Chat subscription, and
there is no three-machine limit. Cloudflare account quotas still apply.

Deploy the [personal relay template](../../infra/sled-connect/README.md), then
open your Sled account menu and choose **Sled Connect**. Save your relay address
on every client. On a command-line host, set it before connecting:

```bash
t3 connect relay --url https://your-relay.workers.dev
t3 connect
```

Sign in to the same Sled account and use the same relay on your other devices.
To change a host's relay, run `t3 connect unlink` first. Changing a client's relay
removes its old relay routes; direct and LAN connections stay available. You can
remove a machine from the Sled Connect account page or run `t3 connect unlink`
on that host.

A relay with an Apple push key also sends [iPhone notifications](#mobile-notifications)
and updates the Live Activity while the app is closed.

### Control a computer with Sled Stream

On the computer you want to control, open **Settings → Devices** and turn on
**Allow Remote Desktop**. On a Mac, grant Screen Recording and Accessibility
and leave **Remote connections** and **Internet access** on.

Sled Stream shows the whole Mac on one virtual display that fits the viewer. The
Mac’s own monitors mirror it while you’re connected. When you disconnect, the
monitors and windows return to how they were. To keep the monitors unchanged,
turn off **Virtual displays**, or pick a monitor or app window in the viewer.

Windows builds that include Sled Stream show the whole PC on one virtual display
that fits the viewer. The PC’s own monitors turn off while you’re connected.
A few seconds after you disconnect, they turn back on and your windows return to
where they were. If the connection drops, this can take up to half a minute. If the
monitors ever stay off, restart the PC.

The virtual display requires the SudoVDA driver. If the driver is missing, the
connection stops. To keep the monitors on, turn off **SudoVDA**, or pick a monitor
or app window in the viewer.

When pairing a viewer, grant **Control desktop** on the host. Standard pairing
leaves that permission off. To add it to a device that is already paired, pair that
device again with a new link. Then connect to the computer’s environment.

- **Web and desktop** — Select **Remote Desktop** in the icon bar on the left, or
  **Open Remote Desktop** in the command palette, then select the computer. It opens
  in its own window; to keep it in the main window, choose **••• → Open on this
  page**. There, click the picture to use your keyboard and press **Esc** to stop.
  In its own window or full screen, **Esc** goes to the computer instead. In full
  screen, move the pointer to the top edge for the controls. To send text in
  another keyboard layout, choose **Options → Type with a text box**.
- **iPhone and iPad** — Open **Settings → Remote Desktop** and tap the
  computer to connect. **•••** holds every setting and a list of the gestures. If
  you leave the app, the session resumes when you return within 10 minutes.
  - An iPhone held upright shows the desktop on top, with a row of keys and a
    trackpad under it. Slide on the trackpad to move the pointer and tap to
    click. To drag, rest a finger for a moment, then move it. Tap with two
    fingers to right-click, slide two to scroll, or pinch to zoom. Swipe with
    three fingers to see all windows or change desktops, as on a Mac trackpad.
    You can also tap the picture itself. The keyboard covers part of the
    trackpad, never the picture.
  - Turn the iPhone sideways to fill the screen with the desktop. The whole
    picture is then the trackpad. To tap and drag directly on it instead, choose
    **Touch** under **••• → Finger**. An iPad starts with **Touch**.
    With Apple Pencil, double-tap the Pencil to right-click.
  - For a shortcut, tap **ctrl**, **shift**, **opt** or **⌘** (**alt** or
    **win** on Windows), then the other key or a click. Hold one down to use it
    with several keys, such as **⌘** and **tab**. Tap it twice to press it alone.
- **Bots** — A bot’s computer opens in Sled Stream when Remote Desktop is set up
  on that computer. Otherwise it opens
  in the original viewer.

Each online computer shows its main screen as it is when you open the list. If one
isn’t set up yet, the list says what to turn on there. While
it is locked, asleep, offline or needs an update, you see the last picture from your
own sessions instead. That picture stays on your device. To delete it, choose
**Remove picture**: under **•••** on web and desktop, or by holding the computer on
iPhone and iPad.

One device controls a computer at a time. Connecting from a second device takes
over, and the first shows **Another device is using this computer**. If your
connection drops, Sled Stream keeps trying to reconnect for two minutes, unless
another device has taken over.

A Mac stays awake and doesn’t start its screen saver while you’re connected. Its
usual sleep and lock settings apply again when you disconnect.

#### Displays and app windows

Select **Choose display or window** to stream one display or a single app
window. On iPhone and iPad, choose under **••• → Show**; **This screen** gives
you a desktop made for your device: wide on an iPhone, and the shape of the screen
on an iPad. On web and desktop, select the computer again to open another window,
up to four, and choose a different app in each. Resizing a window resizes the app
on the remote computer. On iPhone and iPad, use **Fit window to this screen** under
**•••**. The app returns to its earlier size when you disconnect.

Each device remembers its quality, sound and trackpad settings, and the display
or app window you last chose on each computer. If that app window is closed when
you connect, Sled Stream opens the computer’s default display.

#### Quality

- **Sharp text** keeps code readable, and a still screen becomes pixel-perfect.
- **Smooth motion** lowers picture quality before it drops frames.
- **Low data** lowers the resolution and frame rate for slow or metered
  connections.

A Mac, or a Windows PC with an NVIDIA graphics card, streams at up to 120 frames
per second in both, when your screen supports it. Other Windows PCs stream at up
to 60; large displays need Windows 11 24H2 or newer to reach that.

#### Slow or unstable networks

Sled Stream adapts to plane, train and phone networks by itself. While something
moves, the picture gets blurrier, and on very slow networks it also updates less
often. It turns sharp again as soon as the screen is still. Sound then uses less
data, and files take longer so that typing and the picture stay responsive.

Some plane, hotel and company networks block the direct connection. The viewer
then says that the network blocks the connection to this computer. Try another
Wi-Fi or a phone hotspot, or [set up a relay](#remote-desktop-across-networks).

#### Sound, clipboard and files

To hear the computer, select **Play audio**, or tap **••• → Sound** on iPhone
and iPad. The host
also needs **Mac audio** on macOS or **Share computer audio** on Windows.
This shares system output, including other apps on the computer.
Turning off audio sharing on the host ends Sled Stream sessions using audio.

To transfer text, enable **Clipboard sharing** on the host. Then use **Send and
get** or, on iPhone and iPad, **•••**. You can
send plain text up to 8 KB at a time. To copy from the host, copy the text
there after connecting. Sending text to the clipboard leaves it ready to
paste in the app you choose.

If a Mac blocks copying, open **Manage permissions → Clipboard** on the host.
In **Privacy & Security → Paste from Other Apps**, allow the remote desktop
helper. Reconnect and copy the text again.

To move files, turn on **File transfer** on the host. It is off by default.
Files you send are saved in the computer’s **Downloads** folder. To get a file,
copy one file on the computer in Finder or File Explorer, then select **Get copied
file** in the same place. Each file can be up to 1 GB.

Turn off **Allow Remote Desktop** on the host to disconnect active viewers.

### Sound from a Windows host in the original viewer

In the Remote Desktop viewer, open Settings and turn on **Send Audio** to hear
the Windows host's default multimedia output during that session. Windows keeps
playing through its local output. **Mute** silences playback on your viewer.
Send Audio starts off with each new connection.

### Remote Desktop across networks

Sled Connect finds your computer and sets up the connection. The picture itself
goes directly between the viewer and the computer. Some offices, hotels and planes
prevent that by blocking UDP. A TURN relay then passes the picture on, still
encrypted. Direct connections don't use it and still work when it is down.

Add a TURN key to [your own Cloudflare relay](../../infra/sled-connect/README.md#remote-desktop),
and every computer linked to it can use TURN. You don't set anything up on the
computers.

To use a coturn server, or a computer without Sled Connect, configure TURN on the
computer hosting Remote Desktop. This replaces what it gets from Sled Connect. Save
one of these configurations to a private JSON file:

```json
{ "provider": "cloudflare", "keyId": "<TURN key ID>", "apiToken": "<TURN key API token>" }
```

```json
{
  "provider": "coturn",
  "urls": ["turns:turn.example.com:443?transport=tcp"],
  "sharedSecret": "<coturn shared secret>"
}
```

Use a [Cloudflare Realtime TURN key](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
or a coturn server configured for shared-secret authentication. Set
`"relayOnly": true` to require TURN for Remote Desktop on this computer.
Credentials last an hour by default. Set `ttlSeconds` to a value from 600 to 3600
to shorten that lifetime.

Install the configuration on the Remote Desktop host:

```bash
t3 remote-desktop turn set --base-dir <sled-data-directory> <private-json-file>
```

Use the data directory of your desktop host. The command stores the provider
secret in that environment and takes effect at the next negotiation. You can
remove the input file after saving it. Run `t3 remote-desktop turn clear` with
the same `--base-dir` to remove the configuration.

## Pair over a LAN or private network

No account required. Only use plain HTTP on a trusted network. **Keep pairing links and codes private.**

1. On desktop enable **Settings → Sharing & access → Network access**, restart and create a one-time pairing link. On a CLI host use `t3 up --lan` or `t3 serve --lan` in the foreground, then `t3 pair`.
2. On the phone add an environment and choose **Scan QR code** or paste the link, then connect. On a computer open the pairing URL. For plain HTTP use the direct URL since [app.t3.codes](https://app.t3.codes) needs HTTPS.
3. After 30 days of inactivity, pair again. For a lost link, [revoke it and any unknown sessions](#manage-or-revoke-access) before making another.
4. **Encryption on iPhone**: The iPhone app uses HTTPS to macOS, Windows and Linux hosts on your network, checking the host with a key in the pairing code so there is nothing to install. If it stops connecting after you reinstall or reset the host, scan a new pairing code. Browsers use plain HTTP at these addresses.

### Reach one machine several ways

Desktop and mobile prefer direct LAN or Tailscale routes when reachable. **Even with Sled Connect, an automatic LAN route can use unencrypted HTTP (browsers) or pinned LAN HTTPS (iPhone).** On untrusted networks, turn off desktop **Network access** or [bind the background service to loopback](./background-service.md#local-network-access).

On a trusted network, allow T3 Code through Windows Firewall if prompted. In **Settings → Environments**, use **Add route** or reorder routes. A route discovered through Connect still depends on that login. Choose **Pair directly** while connected for independent authentication. Signing out or switching accounts removes Connect routes from this device.

### Tailscale HTTPS

Join both devices to a tailnet with [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) enabled (on Linux, grant [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission)).

- **Desktop**: Enable **Settings → Sharing & access → Tailscale HTTPS**. In WSL-only mode, sign in to Tailscale on Windows and keep WSL localhost forwarding enabled.
- **CLI**: Run `t3 serve --tailscale-serve` or `t3 pair --tailscale` (use `--tailscale-serve-port` if 443 is taken; remove with `tailscale serve --https=443 --set-path=/ off`).

### Balance new threads across machines

On web and desktop with 2+ connected machines, enable **Settings → Environments → Load balancing** (per client) to auto-select a host for new threads in shared projects and for new projects. Machines without a usable provider are skipped. Set each machine to **Prefer**, **Normal**, **Less often**, or **Manual only**.

On mobile, choose **Auto balance** in **New project** to create it on the least busy connected machine.

### Machines that are often offline

Sled Code learns which machines stay online. A machine that is online less than 22 hours on most days, such as a laptop, counts as often offline after two days of use. While another machine is connected or connecting, mobile loads without waiting for it and does not report it as failing to connect. Load balancing picks it only when no other machine can take the thread, also while it is online. There is no setting.

## Desktop-managed SSH

Choose **Settings → Environments → Add environment → SSH** and enter a host or SSH alias. For Duo or 2FA on macOS/Linux enable SSH `ControlMaster` and connect from a terminal first.

- On Linux x64/arm64 or Apple silicon macOS, the host downloads its runtime using `curl` or `wget` and `tar`. Without internet, preinstall the exact `t3` version requested on the host's `PATH` or use a previously cached matching release. Check `ssh user@host 'sh -lc "t3 --version; command -v claude codex"'`.
- Opening desktop on the host can replace the SSH server using the same T3 home and interrupt work. Revoke sessions under **Sharing & access**.

## Browser on a remote environment

On desktop use **Servers** or **Forwarded ports** in the command palette to forward a remote port to localhost. On mobile long-press a localhost link or choose **Open on this device**. Turning off **Settings → Sharing & access → Preview tunnel** on the host disables both. Streamed tabs still work.

### Browser host setup

The first streamed tab downloads about 120 MB of Chromium. On minimal Linux or Ubuntu 23.10+, run `sudo t3 browser setup` once to install libraries, fonts and the sandbox profile. Run T3 Code itself as a regular user.

## Link another environment

To let agents work across machines, open **Settings → Environments → Linked environments → Link** on the source. Select the target and access level. Links are one-way unless you choose **Also link … back**. They don't chain and expire after 30 idle days.

The link and thread permissions both limit access. Below Full access, agents can modify only threads they start and skip project setup scripts. Prefer HTTPS or Tailscale. For a private LAN IP over plain HTTP, put the exact IP in `NO_PROXY` to keep credentials out of proxies. An encrypted link won't fall back to plain HTTP.

### Read a linked machine's threads

Open a remote thread link to follow it read-only. Choose **Connect to interact** for files or actions.

### Continue a thread on another machine

Update both machines. Finish or stop subagents. On an idle thread choose **Continue on another machine** from the menu (long-press on mobile), select the destination and confirm. Choose **Add project and move** to clone a missing project.

The original becomes read-only. Recent messages travel with the thread. Recreate scheduled tasks on the destination.

- **Git** needs a commit. A new worktree receives unpushed commits, edits and new files. Ignored files stay behind. Push first for transfers over 50 MB. An already checked-out branch gives you a detached checkout. A divergent destination branch can block the move.
- Commit and push submodule edits and changed Git LFS content first. Commit parent gitlink changes or avoid **Skip** on the destination. Stage LFS renames, copies and deletions. LFS files arrive as pointers and need Git LFS and a trusted endpoint. LFS inside submodules can't move.
- **No project** allows 10,000 entries and 50 MiB. Ignored files, `.env` variants and `node_modules` stay behind. Links, nested repositories, special files and incompatible names can block transfer.
- Subagent threads stay behind. Check the report for leftover work and `t3code/moved/…` branches. If limited by the link, open the destination and choose **Make it a normal thread** to lift those restrictions.

## Manage or revoke access

In **Settings → Sharing & access** filter to the intended host first. Changes can affect every displayed environment. Revoke unused links and each session for a lost device. **Sign out all other clients** also ends unused pairing links and incoming machine links.

Use `t3 pair --scope orchestration:read` to limit access. Repeat `--scope` for additional permissions. Re-pair to change them. **Account → T3 Connect → Deregister** or `t3 connect unlink` removes the host from Connect. Separately paired devices retain access.

For remote-only desktop use, disable **Settings → Environments → Local environment**.

## Guest links

Enable **Settings → Labs → Guest links** and T3 Connect on the online host. Choose **Share with guest** in the thread menu. The link works in one browser for 24 hours without sign-in.

**Guests see messages, files, reasoning and command output.** They can't browse the workspace or answer approvals. Review each proposed message and attachment before choosing **Send** (runs with the thread's permissions) or **Dismiss**. Choose **Stop sharing** in the thread or **Settings → Sharing & access → Shared threads** to revoke.

## Mobile notifications

Sign in to Connect on the phone and each host (a personal relay needs an Apple push key and an app build with push turned on). Direct pairing alone doesn't deliver push alerts. Enable **Settings → Sharing & access → Publish agent activity** on each host (shares titles, models and status with the relay) and **Settings → Notifications → Device Notifications** on the phone.

Turn on **Only when a thread needs you** to skip alerts for finished turns. Ordinary alerts are muted while the thread is open on your phone. Enable **Live Activity Updates** on iOS (supports approving, denying, or answering from the Lock Screen or Dynamic Island on iOS 18+, and tracks up to four chats on one card). On iOS, thread alerts show the project icon (or bot initials) with a status dot.
