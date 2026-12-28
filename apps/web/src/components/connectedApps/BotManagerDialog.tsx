import { machineSyncFailureMessage } from "@t3tools/client-runtime/machine-sync";
import {
  BOT_MANAGER_FIELDS,
  BOT_MANAGER_STEPS,
  botManagerConnect,
  type BotPasswordManager,
  type SavedLoginDraft,
} from "@t3tools/client-runtime/saved-logins";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, OpenbotVaultRequest } from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { useId, useState } from "react";

import { botVault } from "../../state/botVault";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { Failure } from "./AppsPanel";
import { LoginField } from "./SavedLoginDialog";
import { QUIET } from "./useConnectedAppsAction";

/** Lets bots read a password manager. They sign in to it on their own, apart from other agents. */
export function BotManagerDialog({
  environmentId,
  hostId,
  manager,
  name,
  machine,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly hostId: string;
  readonly manager: BotPasswordManager;
  readonly name: string;
  readonly machine: string;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const id = useId();
  const status = useEnvironmentQuery(
    botVault.manager({ environmentId, input: { hostId, manager } }),
  ).data;
  const change = useAtomCommand(botVault.change, QUIET);
  const [draft, setDraft] = useState<SavedLoginDraft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connected = status?.state === "connected";
  const connecting = busy || status?.state === "connecting";
  const request = botManagerConnect(manager, draft);
  // The machine only says that it failed, never why.
  const failure =
    error ??
    (status?.error == null
      ? null
      : gt`Couldn’t sign in to ${{ name }}. Check these details and try again.`);

  const run = async (next: OpenbotVaultRequest) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    const result = await change({ environmentId, input: { hostId, request: next } });
    setBusy(false);
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      setError(machineSyncFailureMessage(squashAtomCommandFailure(result), m));
    }
    return false;
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {connected ? (
              <T>
                Bots can use <Var>{name}</Var>
              </T>
            ) : (
              <T>
                Let bots use <Var>{name}</Var>
              </T>
            )}
          </DialogTitle>
          <DialogDescription>
            {connected ? (
              manager === "bitwarden" ? (
                <T>They use the logins in the folder named “Shared with OpenBot”.</T>
              ) : status.vaultNames === undefined || status.vaultNames.length === 0 ? (
                <T>They use the logins its service account can read.</T>
              ) : (
                <T>
                  They use the logins in <Var>{status.vaultNames.join(", ")}</Var>.
                </T>
              )
            ) : (
              m(BOT_MANAGER_STEPS[manager])
            )}
          </DialogDescription>
        </DialogHeader>
        {connected && failure === null ? null : (
          <DialogPanel>
            {connected ? null : (
              <form
                id={id}
                className="grid gap-4"
                autoComplete="off"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (request !== null && !connecting) void run(request);
                }}
              >
                {BOT_MANAGER_FIELDS[manager].map((field, index) => (
                  <div key={field.name} className="grid gap-2">
                    <Label htmlFor={`${id}-${field.name}`}>{m(field.label)}</Label>
                    <LoginField
                      id={`${id}-${field.name}`}
                      field={field}
                      value={draft[field.name] ?? ""}
                      autoFocus={index === 0}
                      disabled={connecting}
                      stored={false}
                      onChange={(value) => setDraft((last) => ({ ...last, [field.name]: value }))}
                      onReveal={undefined}
                    />
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">
                  <T>
                    <Var>{machine}</Var> keeps this encrypted, and forgets it when you disconnect.
                  </T>
                </p>
              </form>
            )}
            {failure === null ? null : <Failure message={failure} />}
          </DialogPanel>
        )}
        <DialogFooter>
          {connected ? (
            <>
              <Button
                size="sm"
                variant="destructive-outline"
                disabled={busy}
                onClick={() => {
                  setDraft({});
                  void run({ operation: `vault.${manager}.disconnect` });
                }}
              >
                <T>Disconnect</T>
              </Button>
              <Button size="sm" onClick={onClose}>
                <T>Done</T>
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (status?.state === "connecting") {
                    void change({
                      environmentId,
                      input: { hostId, request: { operation: `vault.${manager}.disconnect` } },
                    });
                  }
                  onClose();
                }}
              >
                <T>Cancel</T>
              </Button>
              <Button type="submit" form={id} size="sm" disabled={request === null || connecting}>
                {connecting ? <Spinner size="xs" /> : null}
                <T>Connect</T>
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
