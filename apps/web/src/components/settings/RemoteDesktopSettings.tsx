import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import type { DesktopRemoteDesktopCommand } from "@t3tools/contracts/desktopRemoteDesktopSettings";
import { useEnvironmentQuery } from "~/state/query";
import { desktopRemoteDesktopAtom, refreshRemoteDesktop } from "~/state/desktopRemoteDesktop";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { AdvancedSettings } from "./AdvancedSettings";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const sharing = [
  ["clipboard", "Clipboard sharing", "Copy and paste between your Mac and paired devices."],
  [
    "files",
    "File transfer",
    "Save files sent from connected devices in Downloads, and let them copy a file you copied during the session.",
  ],
  ["audio", "Mac audio", "Play your Mac’s audio on the connected device."],
  [
    "virtual-display",
    "Virtual displays",
    "Fit the whole desktop to the connected device. Your Mac’s monitors mirror it until the device disconnects.",
  ],
] as const;
const networking = [
  ["remote", "Remote connections", "Allow trusted devices to connect by network address."],
  [
    "internet",
    "Internet access",
    "Connect from outside your local network using your paired Sled connection.",
  ],
  [
    "direct-wireless",
    "Peer-to-peer wireless",
    "Allow nearby Apple devices to connect without a shared Wi-Fi network.",
  ],
] as const;

export function RemoteDesktopSettings() {
  const gt = useGT();
  const bridge = window.desktopBridge?.remoteDesktop;
  const platform = window.desktopBridge?.getClientPlatform();
  const supported = !!bridge && (platform === "darwin" || platform === "win32");
  const query = useEnvironmentQuery(supported ? desktopRemoteDesktopAtom : null);
  const state = query.data;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the mounted settings view synchronized with native helper state and Mac permission changes.
  useEffect(() => {
    if (!supported) return;
    const timer = setInterval(refreshRemoteDesktop, 3_000);
    window.addEventListener("focus", refreshRemoteDesktop);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refreshRemoteDesktop);
    };
  }, [supported]);
  if (!supported || (platform === "win32" && !state?.available)) return null;
  const change = (command: DesktopRemoteDesktopCommand) => {
    if (!bridge || pending) return;
    setPending(true);
    setError(null);
    void bridge
      .change(command)
      .then(refreshRemoteDesktop)
      .catch(() => setError(gt`Could not apply this change. Please try again.`))
      .finally(() => setPending(false));
  };
  const unavailable = !state || pending;
  const sharingDescription = gt`Allow trusted devices to view and control this computer. Turning this off disconnects active sessions.`;
  if (platform === "win32")
    return (
      <SettingsSection id="remote-desktop" title={gt`Remote Desktop`}>
        <SettingsRow
          title={gt`Allow Remote Desktop`}
          description={sharingDescription}
          status={
            state?.inUse
              ? gt`Connected`
              : state?.enabled
                ? state.ready
                  ? gt`Ready`
                  : gt`Starting…`
                : gt`Off`
          }
          control={
            <Switch
              aria-label={gt`Allow Remote Desktop`}
              checked={!!state?.enabled}
              disabled={unavailable}
              onCheckedChange={(enabled) => change({ action: enabled ? "enable" : "disable" })}
            />
          }
        />
        <SettingsRow
          title="SudoVDA"
          description={gt`Use one virtual display sized for the viewer, and turn this PC’s monitors off until the viewer disconnects. Requires the SudoVDA driver. Turn off to share the main screen.`}
          control={
            <Switch
              aria-label="SudoVDA"
              checked={!!state?.preferences["virtual-display"]}
              disabled={unavailable}
              onCheckedChange={(value) =>
                change({ action: "setting", key: "virtual-display", value })
              }
            />
          }
        />
        <SettingsRow
          title={gt`Share computer audio`}
          description={gt`Allow viewers to hear system audio. Turning this off disconnects viewers using audio.`}
          control={
            <Switch
              aria-label={gt`Share computer audio`}
              checked={!!state?.preferences.audio}
              disabled={unavailable}
              onCheckedChange={(value) => change({ action: "setting", key: "audio", value })}
            />
          }
        />
        <SettingsRow
          title={gt`Clipboard sharing`}
          description={gt`Allow connected devices to send text and read text copied during the session.`}
          control={
            <Switch
              aria-label={gt`Clipboard sharing`}
              checked={!!state?.preferences.clipboard}
              disabled={unavailable}
              onCheckedChange={(value) => change({ action: "setting", key: "clipboard", value })}
            />
          }
        />
        <SettingsRow
          title={gt`File transfer`}
          description={gt`Save files sent from connected devices in Downloads, and let them copy a file you copied during the session.`}
          control={
            <Switch
              aria-label={gt`File transfer`}
              checked={!!state?.preferences.files}
              disabled={unavailable}
              onCheckedChange={(value) => change({ action: "setting", key: "files", value })}
            />
          }
        />
        {error && <p role="alert">{error}</p>}
      </SettingsSection>
    );
  const permissionsReady = state?.permissions?.screenRecording && state.permissions.accessibility;
  const status = !state
    ? "Loading…"
    : !state.enabled
      ? "Off"
      : !state.ready
        ? "Starting…"
        : !permissionsReady
          ? "Needs permission"
          : "Ready to connect";
  return (
    <SettingsSection id="remote-desktop" title={gt`Remote Desktop`}>
      <SettingsRow
        title={gt`Allow Remote Desktop`}
        description={sharingDescription}
        status={
          <span role="status" className="text-xs text-muted-foreground">
            {status}
          </span>
        }
        control={
          <Switch
            aria-label={gt`Allow Remote Desktop`}
            checked={state?.enabled ?? false}
            disabled={unavailable}
            onCheckedChange={(enabled) => change({ action: enabled ? "enable" : "disable" })}
          />
        }
      />
      {Boolean(error || query.error) && (
        <p role="alert" className="px-4 text-sm text-destructive">
          {error ?? gt`Could not load Remote Desktop settings.`}
        </p>
      )}
      <fieldset className="mx-4 my-5 space-y-2" disabled={unavailable}>
        <legend className="mb-2 text-sm font-medium">{gt`Host availability`}</legend>
        {(
          [
            [
              "with-t3",
              "With Sled Code",
              "Default · Quitting Sled Code stops remote access. Closing the window keeps it available.",
            ],
            [
              "persistent",
              "Persistent remote desktop",
              "Keep remote access on after quitting Sled Code. Stop it from the menu bar; opening Sled Code starts it again.",
            ],
          ] as const
        ).map(([value, label, description]) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-3 has-checked:border-primary has-checked:bg-primary/5"
          >
            <input
              type="radio"
              name="remote-desktop-lifecycle"
              className="mt-1 accent-primary"
              value={value}
              checked={state?.lifecycle === value}
              onChange={() => change({ action: "lifecycle", value })}
            />
            <span>
              <span className="block text-sm font-medium">{label}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <SettingsRow
        title={gt`macOS permissions`}
        description={
          !state?.permissions
            ? gt`Checking Screen Recording and Accessibility…`
            : gt`Screen Recording: ${{ value1: state.permissions.screenRecording ? "allowed" : "needed" }} · Accessibility: ${{ value2: state.permissions.accessibility ? "allowed" : "needed" }}`
        }
        control={
          <Button
            size="sm"
            variant="outline"
            disabled={unavailable}
            onClick={() => change({ action: "permissions" })}
          >
            {gt`Manage permissions…`}
          </Button>
        }
      />
      <SettingsRow
        title={gt`Pair a device`}
        description={gt`Approve a new iPhone or iPad with a temporary pairing code. Paired devices stay trusted until you revoke them.`}
        control={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={unavailable || !state?.ready || !permissionsReady}
              onClick={() => change({ action: "pair" })}
            >
              {gt`Pair iPhone or iPad…`}
            </Button>
            {state?.pairing && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => change({ action: "cancel-pairing" })}
              >
                {gt`Cancel pairing`}
              </Button>
            )}
          </div>
        }
      />
      <div className="pt-4">
        <h3 className="px-4 pb-1 text-xs font-medium text-muted-foreground">{gt`Sharing`}</h3>
        {sharing.map(([key, title, description]) => (
          <SettingsRow
            key={key}
            title={title}
            description={description}
            control={
              <Switch
                aria-label={title}
                checked={state?.preferences[key] ?? key !== "files"}
                disabled={unavailable}
                onCheckedChange={(value) => change({ action: "setting", key, value })}
              />
            }
          />
        ))}
      </div>
      <AdvancedSettings targetIds={[]}>
        {networking.map(([key, title, description]) => (
          <SettingsRow
            key={key}
            title={title}
            description={description}
            control={
              <Switch
                aria-label={title}
                checked={state?.preferences[key] ?? false}
                disabled={unavailable}
                onCheckedChange={(value) => change({ action: "setting", key, value })}
              />
            }
          />
        ))}
        <SettingsRow
          title={gt`Revoke paired devices`}
          description={gt`Disconnect every desktop device and require them to pair again. You’ll be asked to confirm.`}
          control={
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={unavailable || !state?.ready}
              onClick={() => change({ action: "forget-devices" })}
            >
              {gt`Revoke all devices…`}
            </Button>
          }
        />
      </AdvancedSettings>
    </SettingsSection>
  );
}
