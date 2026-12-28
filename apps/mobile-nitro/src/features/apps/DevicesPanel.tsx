import { useAtomValue } from "@effect/atom-react";
import { machineSyncFailureMessage, syncedMachines } from "@t3tools/client-runtime/machine-sync";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { View } from "nitro-ui-renderer";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Note, ToggleRow } from "../settings/controls.tsx";
import { Invite } from "./AppsPanel.tsx";
import { QUIET } from "./useConnectedAppsAction.ts";

/** The machines that share keys, tools and apps. */
export function DevicesPanel({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const result = useAtomValue(serverEnvironment.machineSync({ environmentId, input: {} }));
  const canWrite = useAtomValue(serverEnvironment.setSavedKey.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = AsyncResult.getOrElse(result, () => null);
  if (status === null) {
    return AsyncResult.isFailure(result) ? (
      <Note tone="danger">{m(msg("This machine didn’t answer. Try again in a moment."))}</Note>
    ) : (
      <View layout={{ alignItems: "center", paddingTop: 48 }}>
        <ActivityIndicator />
      </View>
    );
  }
  const sync = syncedMachines(status, m);
  if (sync.rows.length === 0) {
    return (
      <Invite
        icon="macbook.and.iphone"
        title={m(msg("Use the same setup on every machine"))}
        detail={sync.notice ?? m(msg("Connect another machine to share with it."))}
      />
    );
  }
  const setSynced = async (machine: EnvironmentId, synced: boolean) => {
    setBusy(true);
    setError(null);
    const outcome = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.setSyncedMachine,
      { environmentId, input: { environmentId: machine, synced } },
      QUIET,
    );
    setBusy(false);
    if (outcome._tag === "Failure" && !isAtomCommandInterrupted(outcome)) {
      setError(machineSyncFailureMessage(squashAtomCommandFailure(outcome), mNow));
    }
  };
  const footer = [sync.notice, sync.summary, sync.skipped].filter((line) => line !== null);
  return (
    <>
      <Note>
        {m(
          msg(
            "Machines you turn on share their keys, connected apps, MCP servers and skills. Website logins and cards stay where you saved them.",
          ),
        )}
      </Note>
      <GroupedSection {...(footer.length === 0 ? {} : { footer: footer.join("\n\n") })}>
        {sync.rows.map((machine) => (
          <ToggleRow
            key={machine.environmentId}
            title={machine.label}
            {...(machine.detail === null ? {} : { description: machine.detail })}
            value={machine.synced}
            disabled={!canWrite || !machine.canChange || busy}
            onChange={(synced) => void setSynced(machine.environmentId, synced)}
          />
        ))}
      </GroupedSection>
      {error === null ? null : <Note tone="danger">{error}</Note>}
    </>
  );
}
