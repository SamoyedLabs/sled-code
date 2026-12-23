# Migrating from T3 Code to Sled Code

Sled Code runs alongside T3 Code in its own isolated home (`~/.sled` instead of `~/.t3`) and connects through Sled Connect (`https://connect.samoyedlabs.com`). This guide covers copying your entire T3 Code setup over non-destructively (leaving T3 Code and `~/.t3` intact for rollback), linking a multi-machine fleet, and diagnosing every common snag encountered in practice.

## What gets copied vs. what stays in place

| Location                                                                                                                | Action                                                                                   | Why                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `~/.t3/userdata/` (`statev2.sqlite`, `settings.json`, `themes/`, `attachments/`, `providers/`, provider secrets)        | **Copied** to `~/.sled/userdata/` (with T3 Connect relay/Clerk/peer-link state stripped) | Preserves all projects, threads, turns, settings, and provider OAuth tokens without clashing with T3 Connect tunnels |
| `~/.t3/tools/` (`antigravity-acp`, `chrome-headless-shell`, `agent-device`, `expo-device-hub`, `cloudflared`)           | **Copied** to `~/.sled/tools/`                                                           | Avoids `Antigravity ACP runtime is not installed` errors and first-use re-downloads                                  |
| `~/.t3/caches/*.json` (provider status snapshots, excluding `*-probe.json` and subdirectories)                          | **Copied** to `~/.sled/caches/`                                                          | Avoids Antigravity booting in `"Google account access is not checked yet"` with `0` models                           |
| `~/.t3/scratch`, `~/.t3/projects`, `~/.t3/worktrees`, and your Git repos                                                | **Kept in place** (do not delete)                                                        | Migrated `statev2.sqlite` threads reference these absolute paths; leaving them avoids duplicating tens of GB         |
| `~/.claude`, `~/.codex`, `~/.codex-2`, `~/.gemini`, macOS Keychain (`Claude Code-credentials`, `Codex MCP Credentials`) | **Shared automatically**                                                                 | External CLIs and credentials already live outside `~/.t3`                                                           |

## Quickstart: macOS

1. **Install Sled Code** from the latest [SamoyedLabs/sled-code release](https://github.com/SamoyedLabs/sled-code/releases) into `/Applications/Sled Code.app`.
2. **Stop active turns and quit T3 Code** (and Sled Code, if running) so `statev2.sqlite` has no in-flight runs:

   ```sh
   osascript -e 'tell application "T3 Code (Nightly)" to quit' 2>/dev/null || true
   ```

3. **Copy your full profile non-destructively** (preserves Antigravity symlinks, strips T3 Connect relay/Clerk/peer-link state, copies `tools/` and provider `caches/*.json`, and saves a rollback backup under `~/.sled-backups`):

   ```sh
   python3 scripts/sled/migrate-profile.py apply \
     --source-stopped \
     --preserve-symlinks \
     --reset-connect-state \
     --include-tools \
     --include-provider-caches \
     --home "$HOME/.sled" \
     --backup-root "$HOME/.sled-backups"
   ```

4. **Launch Sled Code** (unset `T3CODE_HOME` if running from inside a T3 Code terminal):

   ```sh
   env -u T3CODE_HOME -u ELECTRON_RUN_AS_NODE open -a "/Applications/Sled Code.app"
   ```

5. **Link this machine to Sled Connect**:
   - In the desktop UI: **Settings → Sled Connect → Sign in**.
   - On a headless Mac (for example over SSH):

     ```sh
     env -u T3CODE_HOME "$HOME/.sled/bin/t3" auth connect link --headless
     ```

     Approve the printed verification URL and short code in any signed-in browser, then restart Sled Code so the `*.samoyedlabs.com` tunnel comes up.

6. **Flip the shell `t3` CLI shim** so `t3` targets Sled Code:

   ```sh
   ln -sfn "$HOME/.sled/bin/t3" "$HOME/.local/bin/t3"
   ```

7. **Switch autostart (always-on Macs only):** if you used a T3 LaunchAgent (`~/Library/LaunchAgents/com.t3tools.t3code.autostart.plist`), unload/disable it (`launchctl bootout gui/$(id -u) ...` and rename to `.disabled`), then enable Sled Code's autostart in Settings or create `~/Library/LaunchAgents/com.samoyedlabs.sledcode.autostart.plist` pointing at `/Applications/Sled Code.app`.

## Quickstart: Windows

`migrate-profile.py` intentionally restricts `apply` to POSIX hosts (`lsof` check). On Windows, run the same non-destructive copy in PowerShell after stopping active turns and quitting T3 Code (and Sled Code):

1. **Install Sled Code** (`Sled Code Setup <version>.exe` from GitHub Releases) into `%LOCALAPPDATA%\Programs\sled-code\Sled Code.exe`.
2. **Archive any stale `%USERPROFILE%\.sled`** if an older Sled install exists:

   ```powershell
   if (Test-Path "$env:USERPROFILE\.sled") {
     Move-Item "$env:USERPROFILE\.sled" "$env:USERPROFILE\.sled.bak-$(Get-Date -Format yyyyMMdd-HHmmss)"
   }
   ```

3. **Copy `userdata`, `tools`, and provider `caches/*.json`** while resetting T3 Connect state (uses SQLite's online backup API via Python 3 so `statev2.sqlite` is cleanly checkpointed):

   ```powershell
   py -3 - <<'PY'
   import os, shutil, sqlite3
   from pathlib import Path

   src_home = Path.home() / ".t3"
   dst_home = Path.home() / ".sled"
   src_ud, dst_ud = src_home / "userdata", dst_home / "userdata"

   skip_top = {
       "clerk", "connection-catalog.json", "relay-clients", "server-runtime.json",
       "server-owner.sqlite", "server-owner.sqlite-wal", "server-owner.sqlite-shm", "server-owner.sqlite-journal",
   }
   skip_secret_prefixes = (
       "cloud-endpoint-", "cloud-linked-user-id", "cloud-relay-", "cloud-mint-",
       "cloud-health-", "cloud-link-revoked", "cloud-cli-", "dpop-proof-", "peer-link-",
   )
   clear_tables = ("peer_environment_links", "auth_pairing_links", "auth_sessions", "auth_connect_devices")

   dst_ud.mkdir(parents=True, exist_ok=True)
   for item in src_ud.iterdir():
       if item.name in skip_top:
           continue
       if item.name.startswith("statev2.sqlite"):
           continue
       target = dst_ud / item.name
       if item.name == "secrets" and item.is_dir():
           target.mkdir(parents=True, exist_ok=True)
           for sec in item.iterdir():
               if any(sec.name.startswith(p) for p in skip_secret_prefixes):
                   continue
               shutil.copy2(sec, target / sec.name)
       elif item.is_dir():
           shutil.copytree(item, target, symlinks=True, dirs_exist_ok=True)
       else:
           shutil.copy2(item, target)

   with sqlite3.connect(src_ud / "statev2.sqlite") as sdb, sqlite3.connect(dst_ud / "statev2.sqlite") as ddb:
       sdb.backup(ddb)
       existing = {r[0] for r in ddb.execute("SELECT name FROM sqlite_master WHERE type='table'")}
       for tbl in clear_tables:
           if tbl in existing:
               ddb.execute(f"DELETE FROM {tbl}")
       ddb.commit()
       assert ddb.execute("PRAGMA quick_check").fetchall() == [("ok",)]

   if (src_home / "tools").is_dir():
       shutil.copytree(src_home / "tools", dst_home / "tools", symlinks=True, dirs_exist_ok=True)
   if (src_home / "caches").is_dir():
       (dst_home / "caches").mkdir(parents=True, exist_ok=True)
       for f in (src_home / "caches").glob("*.json"):
           if f.is_file() and not f.name.endswith("-probe.json"):
               shutil.copy2(f, dst_home / "caches" / f.name)
   print("Copied ~/.t3 -> ~/.sled cleanly.")
   PY
   ```

4. **Launch Sled Code**, sign into Sled Connect (**Settings → Sled Connect** or `%USERPROFILE%\.sled\bin\t3.cmd auth connect link --headless`), and prepend `%USERPROFILE%\.sled\bin` ahead of `%USERPROFILE%\.t3\bin` in your user `PATH` (or update any global npm `t3` shim).

## Multi-machine fleets: peer linking & UI sign-in

Sled Connect makes every host appear in your desktop and mobile sidebar, while **peer links** let an agent on any machine delegate work to any other machine (`t3_environment_links` / `delegate_task`):

1. On each target host, mint a one-time link code (run with `T3CODE_HOME` unset so `t3` hits `~/.sled`):

   ```sh
   env -u T3CODE_HOME t3 environment link-code --access full-access
   ```

2. On each peer host that should be able to delegate to that target, accept the code:

   ```sh
   env -u T3CODE_HOME t3 environment link https://sled-<id>.samoyedlabs.com --code <CODE>
   ```

3. Verify `t3 environment list` reports `reachable, access full-access` for every peer.
4. On each desktop UI you use directly (and on the iOS Sled TestFlight app), sign into **Settings → Sled Connect** with your Sled account so every host appears together in the sidebar.
5. _(macOS remote desktop only)_ Grant **Screen Recording** and **Accessibility** to `Sled Code.app` when macOS prompts.

## Common problems, diagnosis, and fixes

### 1. Sled Connect UI shows `Could not load Sled Connect environments`

- **Cause:** Older deployments of `infra/sled-connect` omitted `b3,traceparent,tracestate` from `Access-Control-Allow-Headers` and omitted `Access-Control-Allow-Origin` on originless `t3code://app` Electron preflights.
- **Diagnose:** Open DevTools (or CDP) in Sled Code Desktop and check the failed `OPTIONS` / `GET` to `https://connect.samoyedlabs.com/v1/environments` for `PreflightMissingAllowOriginHeader` or disallowed request headers.
- **Fix:** Deploy `infra/sled-connect` containing the CORS preflight fix (`worker.ts` + `wrangler.jsonc`). Until the relay worker is redeployed, you can pair each remote machine directly in **Settings → Environments → Add environment** using its `https://sled-<id>.samoyedlabs.com` URL and a pairing token (`t3 pair`).

### 2. `migrate-profile.py` fails with `Symlinks require manual review`

- **Cause:** Antigravity creates symlinks inside `userdata/providers/antigravity/` (such as `config/mcp_config.json` and `usage-home/.gemini/antigravity-cli/cli.log`).
- **Fix:** Re-run with `--preserve-symlinks` so symlinks are copied verbatim without dereferencing their targets.

### 3. `Antigravity ACP runtime is not installed` on migrated threads

- **Cause:** `~/.t3/tools/antigravity-acp` was not copied into `~/.sled/tools/`.
- **Diagnose:**

  ```sh
  ls -la ~/.sled/tools/antigravity-acp
  ```

- **Fix:** Use `--include-tools` during migration, or copy `~/.t3/tools/antigravity-acp` into `~/.sled/tools/` (preserving symlinks and executable permissions) and restart Sled Code.

### 4. Antigravity shows `"Google account access is not checked yet"` with `0` models

- **Cause:** Your `antigravity-oauth-token` files copied over, but Sled Code skips heavy Antigravity probes on cold startup when `~/.sled/caches/antigravity*.json` is missing.
- **Diagnose:** Inspect every enabled provider cache:

  ```sh
  python3 -c '
  import glob, json, os
  for f in sorted(glob.glob(os.path.expanduser("~/.sled/caches/*.json"))):
      if f.endswith("-probe.json"): continue
      d = json.load(open(f))
      if not d.get("enabled"): continue
      print(os.path.basename(f), "inst:", d.get("installed"), "st:", d.get("status"),
            "auth:", (d.get("auth") or {}).get("status"), "models:", len(d.get("models", [])),
            "msg:", d.get("message"))
  '
  ```

- **Fix:** Use `--include-provider-caches` during migration, or quit Sled Code, copy `~/.t3/caches/antigravity*.json` into `~/.sled/caches/`, refresh any newer `antigravity-oauth-token` files from `~/.t3/userdata/providers/antigravity/` (when the `refresh_token` matches), and relaunch Sled Code.

### 5. Sled Code fights T3 Code's relay or shows stale peer links

- **Cause:** `userdata/clerk`, `userdata/relay-clients`, `userdata/secrets/cloud-*` / `peer-link-*`, and `peer_environment_links` / `auth_*` SQLite tables were copied from `~/.t3/userdata`.
- **Fix:** Always pass `--reset-connect-state` to `migrate-profile.py apply`, then sign into Sled Connect fresh and re-create peer links with `t3 environment link`.

### 6. Migrated thread shows a stale `Waiting` turn or old red error banner

- **Cause:** `statev2.sqlite` was copied while T3 Code had an active/queued run, or Sled Code booted once before `antigravity-acp` was copied. Sled Code keeps displaying a thread's last failed-run banner until a new turn runs.
- **Diagnose:** Check run timestamps in `~/.sled/userdata/statev2.sqlite` and recent errors in `~/.sled/userdata/logs/server.trace.ndjson`:

  ```sh
  sqlite3 ~/.sled/userdata/statev2.sqlite \
    "SELECT thread_id, ordinal, status, requested_at, completed_at FROM orchestration_v2_projection_runs WHERE status NOT IN ('completed','failed','cancelled','interrupted');"
  ```

- **Fix:** Click **Stop** on the stale `Waiting` row, dismiss `×` on the old banner, and send a new turn (or start a fresh thread). To prevent this altogether, stop all active turns and quit T3 Code before running `migrate-profile.py apply`.

### 7. `t3` CLI or macOS autostart still launches T3 Code

- **Diagnose:**

  ```sh
  ls -la ~/.local/bin/t3
  ls -la ~/Library/LaunchAgents/*t3* ~/Library/LaunchAgents/*sled* 2>/dev/null
  ```

- **Fix:** Point `~/.local/bin/t3` at `~/.sled/bin/t3` (Windows: put `%USERPROFILE%\.sled\bin` first on `PATH`) and disable `com.t3tools.t3code.autostart.plist` in favor of `com.samoyedlabs.sledcode.autostart.plist`.

## Verification checklist

Run this quick health check on each migrated machine:

```sh
# 1. Server + Sled Connect tunnel healthy
python3 -c '
import json, os, urllib.request
rt = json.load(open(os.path.expanduser("~/.sled/userdata/server-runtime.json")))
port = rt["port"]
code = urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=3).status
print("port:", port, "http:", code, "tunnel:", rt.get("connectTunnel"))
'

# 2. All enabled providers installed, ready, authenticated with models
python3 -c '
import glob, json, os
for f in sorted(glob.glob(os.path.expanduser("~/.sled/caches/*.json"))):
    if f.endswith("-probe.json"): continue
    d = json.load(open(f))
    if not d.get("enabled"): continue
    print(os.path.basename(f), d.get("status"), (d.get("auth") or {}).get("status"), len(d.get("models", [])))
'

# 3. Shell CLI points at Sled Code and peer links are reachable
ls -la ~/.local/bin/t3
env -u T3CODE_HOME t3 environment list
```

## Rollback

Your original `T3 Code (Nightly)` app and `~/.t3` directory are never modified by `migrate-profile.py`. To roll back a macOS host:

```sh
osascript -e 'tell application id "com.t3tools.t3code.remote-dev" to quit'
python3 scripts/sled/migrate-profile.py rollback --source-stopped --backup <backup-dir-from-apply>
```

This verifies the backup, moves `~/.sled` aside without deleting it, and lets you resume T3 Code with your untouched `~/.t3` profile.
