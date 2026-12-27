import { useAtomValue } from "@effect/atom-react";
import {
  machineSyncFailureMessage,
  parseSavedKeyName,
  SAVED_KEY_NAME_HINT,
  syncedMachines,
} from "@t3tools/client-runtime/machine-sync";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, SavedKeyName } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { confirmAlert, promptSecrets } from "../../ui/uikit.ts";
import { ActionRow, Note, ToggleRow } from "../settings/controls.tsx";

// A failure's cause can hold the typed key; keep it out of the console.
const quiet = { reportFailure: false, reportDefect: false } as const;

/** Keys agents may use without asking, and the machines that share them, MCP servers and skills. */
export function MachineSyncSections({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const result = useAtomValue(serverEnvironment.machineSync({ environmentId, input: {} }));
  const canWrite = useAtomValue(serverEnvironment.setSavedKey.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = AsyncResult.getOrElse(result, () => null);
  if (status === null) return null;
  const machines = syncedMachines(status, m);

  const run = async (action: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    setBusy(true);
    setError(null);
    const outcome = await action();
    setBusy(false);
    if (outcome._tag === "Failure" && !isAtomCommandInterrupted(outcome)) {
      setError(machineSyncFailureMessage(squashAtomCommandFailure(outcome), mNow));
    }
  };
  const addKey = async () => {
    const typed = await promptSecrets({
      title: mNow(msg("Add a saved key")),
      message: mNow(msg("Any agent on this machine, and on machines it syncs with, can use it.")),
      fields: [
        { label: mNow(msg("Name")), placeholder: "github-token", secure: false },
        {
          label: mNow(msg("Key")),
          placeholder: mNow(msg("API key, token or private SSH key")),
          secure: true,
        },
      ],
      confirmText: mNow(msg("Save key")),
    });
    if (typed === undefined) return;
    const name = parseSavedKeyName(typed[0] ?? "");
    const value = typed[1] ?? "";
    if (name === undefined || value.trim() === "") {
      setError(mNow(name === undefined ? SAVED_KEY_NAME_HINT : msg("Enter a key.")));
      return;
    }
    await run(() =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.setSavedKey,
        { environmentId, input: { name, value } },
        quiet,
      ),
    );
  };
  const removeKey = async (name: SavedKeyName) => {
    const confirmed = await confirmAlert({
      title: mNow(msg`Remove ${{ name }}?`),
      message: mNow(msg("Agents will ask you for it again. Synced machines remove it too.")),
      confirmTitle: mNow(msg("Remove key")),
    });
    if (!confirmed) return;
    await run(() =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.removeSavedKey,
        { environmentId, input: { name } },
        quiet,
      ),
    );
  };

  return (
    <>
      <GroupedSection
        title={m(msg("Saved keys"))}
        footer={
          status.savedKeys.length === 0
            ? m(
                msg(
                  "Save an API key or SSH key once, and any agent here can use it without asking you.",
                ),
              )
            : m(msg("Tap a key to remove it."))
        }
      >
        {status.savedKeys.map((name) => (
          <ActionRow
            key={name}
            icon="key"
            title={name}
            disabled={!canWrite || busy}
            onPress={() => void removeKey(name)}
          />
        ))}
        <ActionRow
          icon="plus"
          title={m(msg("Add key"))}
          disabled={!canWrite || busy}
          onPress={() => void addKey()}
        />
      </GroupedSection>
      <GroupedSection
        title={m(msg("Synced machines"))}
        footer={[
          m(
            msg(
              "Synced machines share saved keys, MCP servers and your personal skills. A machine you turn off keeps what it already has.",
            ),
          ),
          machines.notice,
          machines.summary,
          machines.skipped,
        ]
          .filter((line) => line !== null)
          .join("\n\n")}
      >
        {machines.rows.map((machine) => (
          <ToggleRow
            key={machine.environmentId}
            title={machine.label}
            {...(machine.detail === null ? {} : { description: machine.detail })}
            value={machine.synced}
            disabled={!canWrite || !machine.canChange || busy}
            onChange={(synced) =>
              void run(() =>
                runAtomCommand(
                  appAtomRegistry,
                  serverEnvironment.setSyncedMachine,
                  { environmentId, input: { environmentId: machine.environmentId, synced } },
                  quiet,
                ),
              )
            }
          />
        ))}
      </GroupedSection>
      {error === null ? null : <Note tone="danger">{error}</Note>}
    </>
  );
}
