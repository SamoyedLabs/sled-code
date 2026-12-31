import { useRef, useState } from "react";
import { View } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import type { OpenbotUpstreamInstallInput } from "@t3tools/contracts/openbotUpstream";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { atomCommandFailureMessage, settlePromise } from "@t3tools/client-runtime/state/runtime";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../../components/ui/Button";
import { BotSheetRow } from "./BotSheetRow";
import { AppText as Text } from "../../components/ui/AppText";
import { T, msg, useGT } from "gt-react-native";
import { m } from "../../i18n/messages";

type Action = "supported" | "latest" | "download" | "install" | "activate" | "rollback";
const actionStatus = {
  supported: m(msg("Checking…")),
  latest: m(msg("Checking…")),
  download: m(msg("Downloading…")),
  install: m(msg("Installing…")),
  activate: m(msg("Switching…")),
  rollback: m(msg("Going back…")),
} satisfies Record<Action, string>;

export function BotRuntimeControls({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const allowed = useAtomValue(openbot.installRuntime.permissionAtom(environmentId));
  if (!allowed) return null;
  return (
    <BotSheetRow icon="arrow.down.circle" label={gt`Bot engine version`}>
      <RuntimePanel environmentId={environmentId} />
    </BotSheetRow>
  );
}

function RuntimePanel({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const query = useEnvironmentQuery(openbot.upstream({ environmentId, input: {} }));
  const check = useAtomCommand(openbot.checkRuntime, { reportFailure: false });
  const stage = useAtomCommand(openbot.stageRuntime, { reportFailure: false });
  const install = useAtomCommand(openbot.installRuntime, { reportFailure: false });
  const activate = useAtomCommand(openbot.activateRuntime, { reportFailure: false });
  const rollback = useAtomCommand(openbot.rollbackRuntime, { reportFailure: false });
  const canCheck = useAtomValue(openbot.checkRuntime.permissionAtom(environmentId));
  const canActivate = useAtomValue(openbot.activateRuntime.permissionAtom(environmentId));
  const canRollback = useAtomValue(openbot.rollbackRuntime.permissionAtom(environmentId));
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const status = query.data;
  const platform = status?.hostPlatform;
  const release = status?.available;
  const asset = release?.assets.find((entry) => entry.platform === platform);
  const installed =
    status?.installation?.installed.filter((entry) => entry.platform === platform) ?? [];
  const act = async (action: Action, input?: OpenbotUpstreamInstallInput) => {
    if (lock.current || !status) return;
    lock.current = true;
    setBusy(action);
    setError(null);
    const settled = await settlePromise(async () => {
      return action === "supported"
        ? await check({ environmentId, input: { version: status.baselineVersion } })
        : action === "latest"
          ? await check({ environmentId, input: {} })
          : action === "rollback"
            ? await rollback({ environmentId, input: {} })
            : input === undefined
              ? null
              : action === "download"
                ? await stage({ environmentId, input })
                : action === "install"
                  ? await install({ environmentId, input })
                  : await activate({ environmentId, input });
    });
    if (settled._tag === "Failure") {
      setError(gt`The engine update didn’t finish. Try again.`);
    } else if (settled.value?._tag === "Failure") {
      setError(atomCommandFailureMessage(settled.value));
    }
    query.refresh();
    lock.current = false;
    setBusy(null);
  };
  return (
    <View className="gap-3">
      <Text className="text-foreground-muted">
        <T>
          Change the version of the bot engine on this computer. Switching restarts it, so work in
          progress may stop.
        </T>
      </Text>
      <Text accessibilityLiveRegion="polite">
        {busy
          ? actionStatus[busy]
          : query.isPending
            ? gt`Loading…`
            : status?.installation?.active
              ? gt`Version in use: ${{ version: status.installation.active.version }}`
              : gt`Using the version already on this computer.`}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button
          label={gt`Find the tested version`}
          disabled={busy !== null || !status || !canCheck}
          onPress={() => void act("supported")}
        />
        <Button
          label={gt`Find the newest version`}
          disabled={busy !== null || !status || !canCheck}
          onPress={() => void act("latest")}
        />
      </View>
      {release && asset && (
        <View className="gap-2">
          <Text>
            {release.version} · {asset.platform} · {Math.ceil(asset.size / 1_048_576)} MB
          </Text>
          {release.compatibility === "requires-validation" && (
            <Text className="text-foreground-muted">
              <T>This version hasn’t been tested with Sled yet.</T>
            </Text>
          )}
          <Button
            label={gt`Download`}
            disabled={busy !== null || !canCheck}
            onPress={() =>
              void act("download", { version: release.version, platform: asset.platform })
            }
          />
          <Button
            label={gt`Install`}
            disabled={
              busy !== null ||
              platform === "win32-x64" ||
              !status?.staged.some(
                (entry) => entry.version === release.version && entry.platform === platform,
              )
            }
            onPress={() =>
              void act("install", { version: release.version, platform: asset.platform })
            }
          />
        </View>
      )}
      {(!platform || platform === "win32-x64") && status && (
        <Text className="text-foreground-muted">
          <T>Sled can’t install engine versions on this kind of computer yet.</T>
        </Text>
      )}
      {installed.map((entry) => (
        <View key={`${entry.version}:${entry.platform}:${entry.sha256}`} className="gap-2">
          <Text>
            {entry.version}
            {status?.installation?.active?.sha256 === entry.sha256
              ? gt` · in use`
              : gt` · installed`}
          </Text>
          <Button
            label={gt`Switch to ${{ version: entry.version }}`}
            disabled={
              busy !== null ||
              !canActivate ||
              !status?.activationAllowed ||
              entry.compatibility !== "pinned-baseline" ||
              status.installation?.active?.sha256 === entry.sha256
            }
            onPress={() =>
              void act("activate", { version: entry.version, platform: entry.platform })
            }
          />
        </View>
      ))}
      {installed.length > 0 && (
        <Text className="text-foreground-muted">
          <T>You can only switch to versions tested with Sled.</T>
        </Text>
      )}
      {status?.installation?.previous && (
        <Button
          label={gt`Go back to ${{ version: status.installation.previous.version }}`}
          disabled={busy !== null || !canRollback || !status.activationAllowed}
          onPress={() => void act("rollback")}
        />
      )}
      {(error || query.error) && (
        <Text accessibilityRole="alert" className="text-danger">
          {error ?? query.error}
        </Text>
      )}
    </View>
  );
}
