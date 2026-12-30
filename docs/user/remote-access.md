# Remote access

Drive T3 Code from your phone, browser (`app.t3.codes`), or another desktop app while your agents run on a host computer or server. The host must stay awake and running while you work.

## Sled Connect (recommended)

Set up your personal relay below before enabling Sled Connect.

Sled Connect makes an environment available to your other devices without setting
up router forwarding. In the desktop app on the host, open **Settings →
Sharing & access**, sign in, and enable **Sled Connect** for that environment.

- **Desktop host**: Open **Settings → Sharing & access**, sign in, and turn on **T3 Connect** (note: closing the desktop app's last window stops its local server—use the [background service](./background-service.md) for unattended access).
- **CLI / headless host**: Run `t3 up` (or `t3 connect` / `t3 up --connect --lan --yes` for non-interactive scripts) and complete the printed sign-in link on any device. Check status with `t3 status [--json]`.
- **Other devices**: Sign in to the same T3 Connect account. Every environment on the account is added and connects by itself. To leave one out on a device, switch it off or remove it in **Settings → Environments**. A removed environment stays removed on that device until you add it again or sign out.

### Add a machine without signing in on it

On the machine you want to add, run this command with a verified email address on your T3 account. Check the address carefully. Whoever owns it can approve the request and control this machine.

```sh
t3 connect --for you@example.com
```

Save the code the command prints. You can close the terminal. Within 7 days, open your account menu → **Sled Connect** on a signed-in device. Check that the code matches before you approve the machine. The background service connects it automatically.

Run `t3 connect request status` to check progress or `t3 connect request cancel` to withdraw the request. If setup fails after the machine uses your approval, run the command again and approve the new code.

### Name your environments

On your other device, sign in to the same Sled Connect account and choose the
environment. On the app.samoyedlabs.com home page with no computer added yet, signing
in adds compatible computers linked to your account. Over SSH, the CLI prints a
browser link and a short code. Open the link on any device, confirm the code
matches, and approve. The CLI continues on its own, so you do not need to forward
an OAuth callback port.

Environments use their machine's name. To rename one on every device, choose **Rename…** from its menu in **Settings → Environments**, run `t3 environment name "Big Box"` on the host, or set `"environmentName"` in its `userdata/settings.json`. Connected devices show the new name right away.

### Approve new devices

By default, any device signed into your Sled Connect account can connect. Turn on **Require approval for new devices** in **Settings → Sharing & access** on the host so new devices must present a short code (valid 10 minutes) that you approve from an existing device or via `t3 auth connect-device approve <code>`. Revoke devices anytime in **Settings → Sharing & access** or `t3 auth connect-device revoke <code>`.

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

A relay with an Apple push key also sends [iPhone notifications](./mobile-notifications.md)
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

- **Desktop host**: Enable **Settings → Sharing & access → Network access** (restarts desktop) and create a one-time pairing link.
- **CLI host**: Run `t3 up --lan` (background service) or `t3 serve --lan` (foreground), then run `t3 pair` to generate a QR code / pairing URL (`t3code://pair` opens directly in the desktop app).
- **Hosted web app (`app.t3.codes`)**: Requires an HTTPS endpoint (T3 Connect or Tailscale HTTPS). For plain HTTP on a LAN, open the direct pairing URL in a local browser or pair from the desktop/mobile app. For custom CAs on Android, install the CA certificate in Android security settings.
- **Encryption**: The iPhone app uses HTTPS to macOS, Windows and Linux hosts on your network. It checks the host with a key in the pairing code, so there is nothing to install. If it stops connecting after you reinstall or reset the host, scan a new pairing code. Browsers use plain HTTP at these addresses.
- **Session lifetime**: Paired devices stay signed in while active; sessions unused for 30 days must re-pair.

### Reach one machine several ways

A host can have multiple routes (LAN, Tailscale, VPN, public URL, SSH, Sled Connect). Sled Code automatically learns LAN and Tailscale routes when network access is enabled, connects over the fastest working route, and switches back to higher-priority routes when you return home. On Android, connections follow the saved order. For example, placing LAN and Tailscale above Sled Connect gives both direct routes time to respond before the app tries the relay. Reorder or add routes in **Settings → Environments** (**Add route**).

Routes Sled Code finds for a machine you added through Sled Connect still sign in through Sled Connect, so they stop working if Sled Connect is unreachable. To make one independent, choose **Pair directly** on that route while you are connected through Sled Connect. The button appears only when the machine runs a Sled Code version that supports it; update the machine if you don't see it. The host then lists this device under **Sharing & access** like any paired device, and you can revoke it there. Signing out of Sled Connect, or switching accounts, removes these routes from the device.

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

In the desktop app, open **Settings → Environments → Add environment → SSH** and enter a host or SSH alias (e.g. `user@example.com`). T3 Code downloads its runtime to `~/.t3/runtime` on the Linux or Apple Silicon macOS host, starts or reuses a server, and manages port forwarding automatically.

- Provider CLIs must be on a non-interactive login shell's `PATH` (check with `ssh user@example.com 'sh -lc "command -v claude codex"'`).
- For 2FA/Duo hosts on macOS/Linux, enable SSH `ControlMaster` in `~/.ssh/config` and open a terminal SSH session first.
- Revoke unused SSH sessions in **Settings → Sharing & access** or `t3 auth session revoke <id>`.
- If you open the T3 Code app on the host itself while a server started over SSH uses the host's default T3 home, the app stops that server and uses the home, and the SSH environment reconnects to the app's server. This interrupts work running on that server. A server from a newer T3 Code version is left running, and the app explains how to stop it.

## Browser on a remote environment

Browser tabs belong to the host environment so you and your agents share them from any device.

- **Streaming & local loading**: Web and mobile stream tabs from the host. In the desktop app, tabs you open for a remote environment load locally while routing `localhost` requests to the host over the **preview tunnel** (so element picker and annotations work locally).
- **Port forwarding (desktop)**: Forward any remote host port to your local `localhost` via the thread's **Servers** list or **Forwarded ports** in the command palette (`Cmd/Ctrl-click` forwards and opens in your browser). Forwards come back when you reopen the app, until you choose **Stop forwarding**.
- **Open on this device (mobile)**: Tap **Open on this device** on a streamed `localhost` tab or long-press a `localhost` link in chat for native touch scrolling.
- **Disable preview tunnel**: Turn off **Settings → Sharing & access → Preview tunnel** on the host (or via [managed policy](./managed-policy.md#other-capabilities)) to disable port forwarding and **Open on this device** (streamed tabs continue working).
- **Take control**: Click **Take control** before typing into an agent's tab, and release control when done.
- **Local servers**: T3 Code lists listening ports from your terminals and agents as `http://localhost:<port>` (set a script's **Preview URL** for HTTPS or subpaths). Disable discovery with `T3CODE_PORT_DISCOVERY=0`.

### Browser host setup

The first server browser tab downloads ~120 MB headless Chromium (shared with [HTML renders](./html-renders.md)). On Ubuntu 23.10+ or minimal Linux containers, run the one-time setup command on the host:

```sh
sudo t3 browser setup
```

This installs an AppArmor profile for Chrome's sandbox plus missing libraries and fonts. Never run the T3 server as root (Chrome's sandbox rejects root); if sandboxing is impossible on your host, set `T3CODE_SERVER_BROWSER_SANDBOX=0` in the server environment and restart.

## Link another environment

Link two T3 Code machines so agents on one can launch, message, delegate to, and manage threads on the other.

1. On the source machine, open **Settings → Environments → Linked environments → Link** (or drag from one machine's `+` to another on the Environments map, or run `t3 environment link <address> --pairing-code <code> --access <mode>`). Use **Link several…** or `--from <file>` for batch linking. Update both machines first: older versions refuse links unless **Settings → Labs → Linked environments** is on (or `"linkedEnvironmentsEnabled": true` in `userdata/settings.json`).
2. Links are one-way (tick **Also link … back** for two-way) and do not chain. Links expire after 30 days of inactivity and can be revoked in **Settings → Sharing & access** or **Forget**.

- **Access boundary**: Agents never get more permissions on the target than the link's access level or their own thread mode. Below Full access, linked agents can only modify threads they started and skip project setup scripts.
- **Delegation**: Agents can target a linked machine with `delegate_task`, or ask you to link an unlinked machine via an in-thread approval card. The task runs in the project there with the same repository, or without a project if there is none. A task that needs its own worktree still needs the project there.

### Read a linked machine's threads

Open a delegated task or thread link on a linked machine to follow it live (read-only) in the right panel without pairing your client directly. Click **Connect to interact** to pair and take action (one-click if the link has Full access and you can manage access). Files, images, and HTML renders stay on the remote machine until you connect directly.

### Continue a thread on another machine

A thread can move to a linked machine with its conversation and its code: commits you have not pushed, uncommitted edits and new files. Choose **Continue on another machine** from the thread's menu or the command palette (the thread's long-press menu on mobile), then pick the machine. The thread has to be idle.

You can also tell the agent to move it, for example "I need to wrap up, move this to my VPS". The agent can only ask: a card in the thread lets you pick the machine and confirm, or decline. Once you accept, the agent finishes its reply, then the thread moves and picks up where it said it would. Sending a message before then cancels the move.

If you choose a machine this app is connected to and it still needs a link, you can set up that link from the move card. If the project is missing, choose **Add project and move** to clone it on the destination as part of the move.

A **No project** thread continues in its own new folder under **No project** on the other machine. Update T3 Code on both machines first. The folder can contain up to 10,000 files and folders and must fit in a 50 MiB transfer. Files excluded by `.gitignore`, `.env` files and their variants, and `node_modules` stay behind. The move stops if the folder contains links, special files, nested Git repositories, or names with colons or backslashes. If the other machine treats two names as the same file, the move also stops. In both cases the original thread stays active.

A Git checkout continues in a new worktree of the project with the same repository. After either kind of move, the copy here becomes read-only with a way to open it there.

If the thread's branch is already checked out on the other machine, that checkout is left alone and the new worktree starts without a branch, on the thread's commit. Scheduled tasks that send to the thread stay on this machine and turn off the next time they run, so create them again on the other machine. Ignored files such as `.env` stay behind, and a move larger than 50 MB asks you to push the branch first. A long conversation arrives with its most recent messages. Submodules are checked out on the other machine from their remotes according to its worktree submodule setting (a move with uncommitted submodule or parent gitlink changes is refused if that setting is **Skip**—commit the parent gitlink change or choose another submodule setting on the other machine), so commit and push any changes inside a submodule first; run `git submodule init -- <path>` there if you later run Git submodule commands in the moved worktree.

If the other machine's branch is not checked out there and has commits this one lacks, the move is refused and nothing changes on either side. Outside **No project**, the thread's folder must be a Git repository with at least one commit.

Update T3 Code on both machines before moving a thread with Git LFS files or subagent branches. Stage any renames, copies or deletions of LFS files before moving. Commit and push new or changed LFS content first. LFS files inside a submodule cannot move.

Git LFS files arrive as pointers. To download their contents, the other machine needs Git LFS installed and a trusted LFS endpoint. If the agent cannot verify the endpoint, it will ask you to confirm it before downloading.

Let subagents finish or stop them before moving. Their threads stay on the original machine. The conversation brings their tasks and last reports, with shorter summaries for older tasks when space is limited.

If a subagent’s separate checkout has only pushed commits that the thread’s branch lacks, the report gives the remote commit. Unpushed work travels as a branch named `t3code/moved/…`. Its last commit includes any uncommitted changes. If the staged version differed, the preceding commit preserves it. These branches travel with the thread on later moves. The report lists work left behind, for example when a checkout contains unpushed LFS files or the bundle would exceed 50 MB.

If the other machine has one of these subagent branches checked out at a different commit, the move is refused. Switch that worktree to another branch before you try again.

Over a link with less than full access, the thread arrives limited the way that link's delegated work is: it runs at most in the link's mode, and its agent cannot change your other threads there or use that machine's links. Moving it from an app that is also connected to the other machine lifts this. Otherwise open the thread there and choose **Make it a normal thread**.

## Manage or revoke access

Manage pairing links and active client sessions in **Settings → Sharing & access** or via `t3 auth --help`.

- **Scoped tokens**: Pass `--scope <scope>` (repeatable) to `t3 pair`, `t3 auth pairing create`, or `t3 auth session issue` to restrict permissions (e.g. `orchestration:read`, `source-control:write`, `filesystem:read`, `filesystem:write`, `terminal:operate`, `relay:configure`). Re-pair with a fresh link to change an existing client's scopes.
- **Deregister from T3 Connect**: Open your account menu → **T3 Connect → Deregister** (or `t3 connect unlink` / `t3 connect logout` on CLI hosts). Idle tunnels are automatically cleaned up after 5–10 minutes offline and recreated on reconnect (hosts on older versions offline for 7+ days need an update first).
- Treat pairing URLs and codes as passwords—never paste them into logs or screenshots.

## Desktop app as a remote only

Switch off **Settings → Environments → Local environment** in the desktop app to run with no local server, WSL backend, or incoming connections while continuing to drive remote hosts (if a local background service uses the same T3 home, **Open in** still works locally).

## Troubleshooting

The selected scopes replace the default permissions. The same option works with
`t3 auth pairing create` and `t3 auth session issue`; each command's
`--help` lists the available scopes. Without `--scope`, pairing tokens and issued
bearer sessions get the standard client permissions, including managing access.
Setting up or replacing a Sled Connect link requires the separate `relay:configure` permission.
A terminal or a full-access agent on the host can reach those as well, so a
client that should not manage access also needs to go without `terminal:operate`
and `orchestration:operate`.

To change an existing client's permissions, create a fresh pairing link with the
scopes it needs. In a browser opened directly on the environment, open that link
to replace the browser's current grant. For mobile or a saved remote environment
in web or desktop, use **Add Environment** with the fresh link or code; pairing
the same environment replaces its saved grant. Reconnecting alone does not change
permissions.

Grouping checkouts does not combine their permissions. Shared project settings
require `orchestration:operate` on every member environment; actions on one
checkout use that checkout's permissions.

`source-control:write` covers direct Git and pull request changes made from the
client: pushing, switching or creating branches, cloning, and removing
worktrees. It does not restrict what a task does. Starting a task in a new
worktree still creates that branch and worktree with `orchestration:operate`,
and the agent it runs can use Git however the environment allows.

Settings changes, provider management, environment maintenance, access
management, and Sled Connect preferences can each be granted separately. Setting
up or replacing a Sled Connect link requires the administrative
`relay:configure` permission. `relay:write` covers preferences and unlinking.
New pairings without `--scope` include the standard client permissions. Existing clients keep the
permissions they paired with and can stay connected after an update, but newly
separated features may require pairing again with the permissions they need.
Older clients may show controls that the server denies. Create a fresh pairing
link to change a client's permissions.

`filesystem:read` allows browsing host files, opening workspace files, and viewing
local changes. Add `filesystem:write` to allow editing files or saving plans to
the workspace. These scopes control direct file access from the client.

Some permissions also give a client indirect access. With `terminal:operate`,
a client can run commands that read or change any files the server’s OS account
can access, even when the pairing link omits file permissions. With
`relay:configure`, a client can replace the trusted issuer of pairing
credentials. Grant these permissions only to clients you trust with those
capabilities.

To remove an environment from Sled Connect, open your account menu's **Sled Connect**
page, or **Settings → Sled Connect** on mobile, and choose **Deregister**. This
revokes its cloud access and frees its host space even when the environment is
offline or has been wiped. When Sled Connect rejects a host's link, the host
shows that it was removed from Sled Connect. To link it again, turn on
**Sled Connect** in **Settings → Sharing & access** on web or desktop, or turn on
**Live Activity Updates** in **Settings → Notifications** on mobile; if it is
already on, turn it off and on again. Either needs a client paired with
`relay:read`, `relay:write`, and `relay:configure`. The desktop app's own session
and the startup pairing link include all three; a pairing link created in
**Settings → Sharing & access** needs `relay:configure` selected. You can also
run `t3 connect link` on the host and then restart Sled Code there. A
command-line host that released its tunnel when it last stopped may link itself
again on its next start; run `t3 connect unlink` on that host to keep it off.
Removing an environment from a device's connection settings only forgets it on
that device and doesn't change your Sled Connect account. A device keeps a saved
environment after it's deregistered until you remove it from that device.

When idle tunnel cleanup is enabled, Sled Connect removes a linked environment's
tunnel after it stays offline for several minutes. The environment stays linked
and keeps the same address. When the host starts again or wakes, Sled Connect
creates a replacement tunnel on its own. You do not need to pair again. Cleanup
usually runs five to ten minutes after the tunnel goes down.

Sled Connect also removes the tunnel of an environment running an older version of
T3 Code once it has been offline for seven days. That environment shows a message
asking you to update. Start T3 Code on that computer and update it to the latest
version; it reconnects at the same address without pairing again.

On a command-line host, `t3 connect unlink` disables exposure while retaining
your login; `t3 connect logout` also clears that login. Background-service
[removal](./background-service.md#manage-the-service) is separate.

Treat pairing URLs and authorization codes as passwords. Do not include them in
screenshots, logs, or bug reports.

## Sled Connect troubleshooting

When a Sled Connect connection fails, see
[Sled Connect troubleshooting](./t3-connect-troubleshooting.md). It explains each
error, where the problem is, and how to fix it.

## Using the Desktop App as a Remote Only

If a computer should only drive work running elsewhere, turn off its local environment. In the
desktop app, open **Settings → Environments** and switch off **Local
environment**. T3 Code restarts without a local server: no local agents or terminals run, WSL
backends stay off, and other devices can no longer connect to this computer. Your projects,
history, and saved connections are kept, and you keep working through pairing, Sled Connect, or SSH.
If a [background service](./background-service.md) on this computer uses the same T3 home, the
app still treats it as this computer: **Open in** and file reveal for its projects run here,
whichever connection you reach it through.

Switch **Local environment** back on in the same place to restart with your previous local
settings.
See [T3 Connect troubleshooting](./t3-connect-troubleshooting.md) for step-by-step connection diagnostics, and [Outside agents](./outside-agents.md) for MCP connections.
