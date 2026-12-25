import { useAtomValue } from "@effect/atom-react";
import {
  CONNECTED_APPS_PURPOSE,
  connectedAppsFailureMessage,
  connectedAppsView,
} from "@t3tools/client-runtime/connected-apps";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

// The opened link signs a browser in; keep it out of the console.
const quiet = { reportFailure: false, reportDefect: false } as const;

/** The accounts agents work with, such as Gmail and Linear, run by one of the user's machines. */
export function ConnectedAppsSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(serverEnvironment.connectedApps({ environmentId, input: {} }));
  const canWrite = useAtomValue(
    serverEnvironment.setConnectedAppsEnabled.permissionAtom(environmentId),
  );
  const setEnabled = useAtomCommand(serverEnvironment.setConnectedAppsEnabled, quiet);
  const openApps = useAtomCommand(serverEnvironment.openConnectedApps, quiet);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (query.data === null) return null;
  const view = connectedAppsView(query.data, m);

  const run = async <A,>(action: () => Promise<AtomCommandResult<A, unknown>>) => {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (result._tag === "Success") return result.value;
    if (!isAtomCommandInterrupted(result)) {
      setError(connectedAppsFailureMessage(squashAtomCommandFailure(result), m));
    }
    return null;
  };

  return (
    <>
      <SettingsSection
        title={gt`Connected apps`}
        footer={`${m(CONNECTED_APPS_PURPOSE)}\n\n${view.detail}`}
      >
        <SettingsSwitchRow
          icon="square.grid.2x2"
          label={gt`Use connected apps`}
          value={view.on}
          disabled={!canWrite || busy || !view.canChange}
          onValueChange={(enabled) =>
            void run(() => setEnabled({ environmentId, input: { enabled } }))
          }
        />
        {view.opens === "anywhere" ? (
          <SettingsActionRow
            icon="arrow.up.right"
            label={gt`Manage apps`}
            disabled={!canWrite || busy}
            onPress={() =>
              void run(() => openApps({ environmentId, input: {} })).then((link) =>
                link === null ? undefined : tryOpenExternalUrl(link.url, "connected-apps"),
              )
            }
          />
        ) : null}
      </SettingsSection>
      {error !== null ? (
        <Text accessibilityRole="alert" className="px-2 text-sm text-danger-foreground">
          {error}
        </Text>
      ) : null}
    </>
  );
}
