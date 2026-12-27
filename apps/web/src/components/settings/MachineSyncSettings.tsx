import {
  machineSyncFailureMessage,
  parseSavedKeyName,
  SAVED_KEY_NAME_HINT,
  syncedMachines,
} from "@t3tools/client-runtime/machine-sync";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, SavedKeyName } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useId, useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { SecretInput } from "./SecretInput";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

// A failure's cause can hold the typed key; keep it out of the console.
const quiet = { reportFailure: false, reportDefect: false } as const;

/** Keys agents may use without asking. */
export function SavedKeysSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const query = useEnvironmentQuery(serverEnvironment.machineSync({ environmentId, input: {} }));
  const canWrite = useAtomValue(serverEnvironment.setSavedKey.permissionAtom(environmentId));
  const removeSavedKey = useAtomCommand(serverEnvironment.removeSavedKey, quiet);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<SavedKeyName | null>(null);
  const [error, setError] = useState<string | null>(null);
  const status = query.data;

  return (
    <>
      <SettingsSection
        {...setting("saved-keys")}
        headerAction={
          canWrite ? (
            <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
              <PlusIcon className="size-3" aria-hidden />
              <T>Add key</T>
            </Button>
          ) : null
        }
      >
        {status === null ? (
          <SettingsRow title={query.error ?? gt`Loading saved keys…`} />
        ) : status.savedKeys.length === 0 ? (
          <SettingsRow
            title={gt`No saved keys.`}
            description={gt`Save an API key or SSH key once, and any agent here can use it without asking you.`}
          />
        ) : (
          status.savedKeys.map((name) => (
            <SettingsRow
              key={name}
              title={<span className="min-w-0 wrap-anywhere">{name}</span>}
              control={
                canWrite ? (
                  <Button size="xs" variant="ghost" onClick={() => setRemoving(name)}>
                    <T>Remove</T>
                  </Button>
                ) : null
              }
            />
          ))
        )}
        {error !== null ? (
          <p role="alert" className="px-4 py-3 text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </SettingsSection>
      {adding ? (
        <AddSavedKeyDialog
          environmentId={environmentId}
          taken={status?.savedKeys ?? []}
          onClose={() => setAdding(false)}
        />
      ) : null}
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Remove <Var>{removing}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>Agents will ask you for it again. Synced machines remove it too.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                if (removing === null) return;
                setRemoving(null);
                setError(null);
                void removeSavedKey({ environmentId, input: { name: removing } }).then((result) => {
                  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                    setError(machineSyncFailureMessage(squashAtomCommandFailure(result), messages));
                  }
                });
              }}
            >
              <T>Remove key</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** The machines that share saved keys, MCP servers and skills. */
export function SyncedMachinesSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const query = useEnvironmentQuery(serverEnvironment.machineSync({ environmentId, input: {} }));
  const canWrite = useAtomValue(serverEnvironment.setSavedKey.permissionAtom(environmentId));
  const setSyncedMachine = useAtomCommand(serverEnvironment.setSyncedMachine, quiet);
  const [changing, setChanging] = useState<EnvironmentId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const machines = query.data === null ? null : syncedMachines(query.data, messages);

  const report = (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(machineSyncFailureMessage(squashAtomCommandFailure(result), messages));
    }
  };

  return (
    <SettingsSection {...setting("synced-machines")}>
      <p className="px-4 py-3 text-xs text-muted-foreground">
        <T>
          Synced machines share saved keys, MCP servers and your personal skills. A machine you turn
          off keeps what it already has.
        </T>
      </p>
      {machines?.rows.map((machine) => (
        <SettingsRow
          key={machine.environmentId}
          title={<span className="min-w-0 wrap-anywhere">{machine.label}</span>}
          description={machine.detail}
          control={
            <Switch
              checked={machine.synced}
              disabled={!canWrite || !machine.canChange || changing !== null}
              aria-label={gt`Sync ${{ machine: machine.label }}`}
              onCheckedChange={(synced) => {
                setChanging(machine.environmentId);
                setError(null);
                void setSyncedMachine({
                  environmentId,
                  input: { environmentId: machine.environmentId, synced },
                })
                  .then(report)
                  .finally(() => setChanging(null));
              }}
            />
          }
        />
      ))}
      {[machines?.notice, machines?.summary, machines?.skipped].map((line) =>
        line ? (
          <p key={line} className="px-4 py-3 text-sm wrap-anywhere text-muted-foreground">
            {line}
          </p>
        ) : null,
      )}
      {error !== null ? (
        <p role="alert" className="px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </SettingsSection>
  );
}

function AddSavedKeyDialog({
  environmentId,
  taken,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly taken: ReadonlyArray<string>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const id = useId();
  const setSavedKey = useAtomCommand(serverEnvironment.setSavedKey, quiet);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = parseSavedKeyName(name);
  const save = async () => {
    if (saving || parsed === undefined || value.trim() === "") return;
    setSaving(true);
    setError(null);
    const result = await setSavedKey({ environmentId, input: { name: parsed, value } });
    setSaving(false);
    if (result._tag === "Success") return onClose();
    if (isAtomCommandInterrupted(result)) return;
    setError(machineSyncFailureMessage(squashAtomCommandFailure(result), messages));
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-md" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>
            <T>Add a saved key</T>
          </DialogTitle>
          <DialogDescription>
            <T>Any agent on this machine, and on machines it syncs with, can use it.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id={id}
            className="grid gap-4"
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor={`${id}-name`}>
                <T>Name</T>
              </Label>
              <Input
                id={`${id}-name`}
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder="github-token"
                value={name}
                disabled={saving}
                onChange={(event) => setName(event.target.value)}
              />
              {name.trim() !== "" && parsed === undefined ? (
                <p className="text-sm text-destructive">{messages(SAVED_KEY_NAME_HINT)}</p>
              ) : parsed !== undefined && taken.includes(parsed) ? (
                <p className="text-sm text-muted-foreground">
                  <T>This replaces the key saved under that name.</T>
                </p>
              ) : null}
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${id}-value`}>
                <T>Key</T>
              </Label>
              <SecretInput
                id={`${id}-value`}
                placeholder={gt`API key, token or private SSH key`}
                value={value}
                disabled={saving}
                onChange={(event) => setValue(event.target.value)}
              />
            </div>
          </form>
        </DialogPanel>
        {error !== null ? (
          <p className="px-6 text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            type="submit"
            form={id}
            size="sm"
            disabled={saving || parsed === undefined || value.trim() === ""}
          >
            <T>Save key</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
