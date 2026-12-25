import { useAtomValue } from "@effect/atom-react";
import {
  CONNECTED_APPS_PURPOSE,
  connectedAppsFailureMessage,
  connectedAppsView,
} from "@t3tools/client-runtime/connected-apps";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { openUrl } from "../../platform/native.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { ActionRow, Note, ToggleRow } from "./controls.tsx";

// The opened link signs a browser in; keep it out of the console.
const quiet = { reportFailure: false, reportDefect: false } as const;

/** The accounts agents work with, such as Gmail and Linear, run by one of the user's machines. */
export function ConnectedAppsSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const result = useAtomValue(serverEnvironment.connectedApps({ environmentId, input: {} }));
  const canWrite = useAtomValue(
    serverEnvironment.setConnectedAppsEnabled.permissionAtom(environmentId),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = AsyncResult.getOrElse(result, () => null);
  if (status === null) return null;
  const view = connectedAppsView(status, m);

  const run = async <A,>(action: () => Promise<AtomCommandResult<A, unknown>>) => {
    setBusy(true);
    setError(null);
    const outcome = await action();
    setBusy(false);
    if (outcome._tag === "Success") return outcome.value;
    if (!isAtomCommandInterrupted(outcome)) {
      setError(connectedAppsFailureMessage(squashAtomCommandFailure(outcome), mNow));
    }
    return null;
  };

  return (
    <>
      <GroupedSection
        title={m(msg("Connected apps"))}
        footer={`${m(CONNECTED_APPS_PURPOSE)}\n\n${view.detail}`}
      >
        <ToggleRow
          title={m(msg("Use connected apps"))}
          value={view.on}
          disabled={!canWrite || busy || !view.canChange}
          onChange={(enabled) =>
            void run(() =>
              runAtomCommand(
                appAtomRegistry,
                serverEnvironment.setConnectedAppsEnabled,
                { environmentId, input: { enabled } },
                quiet,
              ),
            )
          }
        />
        {view.opens === "anywhere" ? (
          <ActionRow
            icon="arrow.up.right"
            title={m(msg("Manage apps"))}
            disabled={!canWrite || busy}
            onPress={() =>
              void run(() =>
                runAtomCommand(
                  appAtomRegistry,
                  serverEnvironment.openConnectedApps,
                  { environmentId, input: {} },
                  quiet,
                ),
              ).then((link) => (link === null ? undefined : openUrl(link.url)))
            }
          />
        ) : null}
      </GroupedSection>
      {error === null ? null : <Note tone="danger">{error}</Note>}
    </>
  );
}
