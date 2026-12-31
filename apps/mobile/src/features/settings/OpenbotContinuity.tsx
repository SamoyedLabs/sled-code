import { useState } from "react";
import { View } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OpenbotContinuityCommand } from "@t3tools/contracts/openbot-continuity";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function OpenbotContinuity({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const query = useEnvironmentQuery(openbot.continuity({ environmentId, input: {} }));
  const command = useAtomCommand(openbot.continuityCommand);
  const allowed = useAtomValue(openbot.continuityCommand.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (input: OpenbotContinuityCommand) => {
    if (busy || !allowed) return;
    setBusy(true);
    setError(null);
    const result = await command({ environmentId, input });
    if (result._tag === "Failure") setError(atomCommandFailureMessage(result));
    query.refresh();
    setBusy(false);
  };
  const state = query.data;
  const problem = error ?? query.error ?? state?.lastError;
  return (
    <SettingsSection title={gt`Notifications`}>
      <SettingsSwitchRow
        label={gt`Send bot notifications to this phone`}
        subtitle={
          !state || state.transport === "configured"
            ? gt`Reminders, results and requests, even when Sled is closed.`
            : state.transport === "unsupported"
              ? gt`This computer’s notification service doesn’t support bots.`
              : gt`Link this computer and your phone to the same account first.`
        }
        value={state?.enabled ?? false}
        disabled={
          !state || !allowed || busy || (!state.enabled && state.transport !== "configured")
        }
        onValueChange={(enabled) => void send({ action: "configure", enabled })}
      />
      {state && state.pending > 0 && (
        <ListActionRow
          label={gt`Send waiting notifications (${{ count: state.pending }})`}
          disabled={!allowed}
          loading={busy}
          onPress={() => void send({ action: "retry" })}
        />
      )}
      {problem && (
        <View className="px-4 pb-3">
          <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
            {problem}
          </Text>
        </View>
      )}
    </SettingsSection>
  );
}
