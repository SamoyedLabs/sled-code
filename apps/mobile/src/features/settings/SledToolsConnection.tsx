import { useState } from "react";
import { View } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import type { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { sledToolAccessOptions } from "@t3tools/client-runtime/openbot/presentation";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotMenuRow } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";

export function SledToolsConnection({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const query = useEnvironmentQuery(openbot.sledTools({ environmentId, input: {} }));
  const allowed = useAtomValue(openbot.connectSledTools.permissionAtom(environmentId));
  const connect = useAtomCommand(openbot.connectSledTools, { reportFailure: false });
  const disconnect = useAtomCommand(openbot.disconnectSledTools, { reportFailure: false });
  const [picked, setPicked] = useState<AuthMcpClientAccess | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = query.data;
  const state = status?.state;
  const connected = state === "connected";
  const access = picked ?? status?.access ?? "read-only";
  const act = async (run: () => ReturnType<typeof connect | typeof disconnect>) => {
    if (busy || !allowed) return;
    setBusy(true);
    setError(null);
    const result = await run();
    if (result._tag === "Failure") setError(atomCommandFailureMessage(result));
    query.refresh();
    setPicked(null);
    setBusy(false);
  };
  const connectWith = (next: AuthMcpClientAccess) =>
    void act(() => connect({ environmentId, input: { access: next } }));
  const removing = state === "revocation-pending" || state === "cleanup-pending";
  return (
    <SettingsSection
      title={gt`Sled tools`}
      footer={gt`Lets bots look at your Sled projects and hand off coding work. Each bot still follows its own permissions.`}
    >
      <ListRowLayout
        icon="hammer"
        label={gt`Status`}
        description={
          connected && status?.expiresAt
            ? gt`Until ${{ date: new Date(status.expiresAt).toLocaleDateString() }}`
            : undefined
        }
        detail={
          !state
            ? query.isPending
              ? gt`Checking…`
              : gt`Unknown`
            : connected
              ? gt`Connected`
              : state === "expired"
                ? gt`Expired`
                : state === "host-unavailable"
                  ? gt`Bots are off`
                  : removing
                    ? gt`Not fully disconnected`
                    : gt`Not connected`
        }
      />
      <BotMenuRow
        icon="lock"
        label={gt`What bots may do`}
        value={access}
        options={sledToolAccessOptions.map((item) => ({ id: item.value, name: item.label }))}
        disabled={!allowed || busy || !state}
        onChange={(id) => {
          const next = sledToolAccessOptions.find((item) => item.value === id)?.value;
          if (!next) return;
          setPicked(next);
          if (connected) connectWith(next);
        }}
      />
      {!connected && !removing && (
        <ListActionRow
          icon="cable.connector"
          label={state === "expired" ? gt`Connect again` : gt`Connect`}
          loading={busy}
          disabled={!allowed || !state || state === "host-unavailable"}
          onPress={() => connectWith(access)}
        />
      )}
      {state && state !== "disconnected" && (state !== "host-unavailable" || status?.access) && (
        <ListActionRow
          icon="xmark"
          tone="danger"
          label={removing ? gt`Finish disconnecting` : gt`Disconnect`}
          disabled={!allowed || busy}
          onPress={() => void act(() => disconnect({ environmentId, input: {} }))}
        />
      )}
      {(error || query.error) && (
        <View className="px-4 pb-3">
          <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
            {error ?? query.error}
          </Text>
        </View>
      )}
    </SettingsSection>
  );
}
