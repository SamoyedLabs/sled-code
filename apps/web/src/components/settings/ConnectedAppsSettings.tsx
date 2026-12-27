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
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useOpenInSystemBrowser } from "../../browser/useOpenInSystemBrowser";
import { reserveTab } from "../../localApi";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

// The opened link signs a browser in; keep it out of the console.
const quiet = { reportFailure: false, reportDefect: false } as const;

/** The accounts agents work with, such as Gmail and Linear, run by one of the user's machines. */
export function ConnectedAppsSettings({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(serverEnvironment.connectedApps({ environmentId, input: {} }));
  const canWrite = useAtomValue(
    serverEnvironment.setConnectedAppsEnabled.permissionAtom(environmentId),
  );
  const setEnabled = useAtomCommand(serverEnvironment.setConnectedAppsEnabled, quiet);
  const openApps = useAtomCommand(serverEnvironment.openConnectedApps, quiet);
  const openInBrowser = useOpenInSystemBrowser(environmentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = query.data === null ? null : connectedAppsView(query.data, m);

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
    <SettingsSection {...setting("connected-apps")}>
      <SettingsRow
        title={gt`Use connected apps`}
        description={m(CONNECTED_APPS_PURPOSE)}
        control={
          <Switch
            checked={view?.on ?? false}
            disabled={!canWrite || busy || view === null || !view.canChange}
            aria-label={gt`Use connected apps`}
            onCheckedChange={(enabled) =>
              void run(() => setEnabled({ environmentId, input: { enabled } }))
            }
          />
        }
      />
      {view === null ? (
        query.error === null ? null : (
          <SettingsRow title={query.error} />
        )
      ) : (
        <SettingsRow
          title={<span className="font-normal text-muted-foreground">{view.detail}</span>}
          control={
            view.opens !== null && canWrite ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  const tab = reserveTab();
                  void run(() => openApps({ environmentId, input: {} })).then(async (link) => {
                    if (link === null) {
                      tab?.close();
                      return;
                    }
                    try {
                      await openInBrowser(link.url, tab);
                    } catch (cause) {
                      tab?.close();
                      setError(cause instanceof Error ? cause.message : gt`Unable to open link.`);
                    }
                  });
                }}
              >
                <T>Manage apps</T>
              </Button>
            ) : null
          }
        />
      )}
      {error !== null ? (
        <p role="alert" className="px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </SettingsSection>
  );
}
