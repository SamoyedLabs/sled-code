import {
  connectedAppAccountLabel,
  connectedAppFieldLabel,
  connectedAppKeyReady,
  connectedAppMethodHint,
  connectedAppMethodLabel,
  connectedAppMethods,
  connectedAppMethodSwitch,
  connectedAppSummary,
} from "@t3tools/client-runtime/connected-apps";
import type {
  ConnectedApp,
  ConnectedAppAccount,
  ConnectedAppOffer,
  ConnectedAppService,
  ConnectedAppSignInMethod,
  EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { CheckIcon, ExternalLinkIcon } from "lucide-react";
import { useId, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SecretInput } from "../settings/SecretInput";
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
import { Dialog, DialogDescription, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { Failure } from "./AppsPanel";
import { ConnectedAppIcon } from "./ConnectedAppIcon";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction";

type KeyMethod = Extract<ConnectedAppSignInMethod, { type: "key" }>;

/** One app: connecting it, its accounts, and disconnecting it. */
export function ConnectAppDialog({
  environmentId,
  offer,
  app,
  canWrite,
  failure,
  onRetry,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly offer: ConnectedAppOffer;
  /** Undefined until the machine has it ready. */
  readonly app: ConnectedApp | undefined;
  readonly canWrite: boolean;
  /** Why the machine could not get it ready. */
  readonly failure: string | null;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}) {
  const removeApp = useAtomCommand(serverEnvironment.removeConnectedApp, QUIET);
  const action = useConnectedAppsAction(environmentId);
  const [removing, setRemoving] = useState(false);
  const connected = app !== undefined && connectedAppSummary(app).connected;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-sm">
        <DialogPanel>
          <div className="flex flex-col items-center gap-6 pt-4">
            <div className="flex flex-col items-center gap-3 text-center">
              <ConnectedAppIcon icon={offer.icon} large />
              <DialogTitle>{offer.name}</DialogTitle>
              {offer.description ? (
                <DialogDescription>{offer.description}</DialogDescription>
              ) : null}
            </div>
            <div className="flex w-full flex-col gap-4">
              {app !== undefined ? (
                app.services.length === 0 ? (
                  <p className="flex items-center justify-center gap-2 text-sm">
                    <CheckIcon aria-hidden className="size-4 text-success-foreground" />
                    <T>Your agents can use it now.</T>
                  </p>
                ) : (
                  app.services.map((service) => (
                    <Service
                      key={service.id}
                      environmentId={environmentId}
                      app={app}
                      service={service}
                      named={app.services.length > 1}
                      canWrite={canWrite}
                    />
                  ))
                )
              ) : failure === null ? (
                <p className="flex min-h-9 items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Spinner size="xs" />
                  <T>Getting it ready…</T>
                </p>
              ) : (
                <div className="flex flex-col items-center gap-3 text-center">
                  <Failure message={failure} />
                  <Button size="sm" variant="outline" onClick={onRetry}>
                    <T>Try again</T>
                  </Button>
                </div>
              )}
              {action.error === null ? null : <Failure message={action.error} />}
            </div>
            {app !== undefined && canWrite ? (
              <Button
                size="sm"
                variant="ghost-destructive"
                disabled={action.busy}
                onClick={() => setRemoving(true)}
              >
                {connected ? <T>Disconnect</T> : <T>Remove app</T>}
              </Button>
            ) : null}
          </div>
        </DialogPanel>
      </DialogPopup>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Disconnect <Var>{offer.name}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>Your agents can’t use it any more, and its accounts are forgotten.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setRemoving(false);
                if (app === undefined) return;
                void action
                  .run(() => removeApp({ environmentId, input: { app: app.id } }))
                  .then((removed) => {
                    if (removed !== null) onClose();
                  });
              }}
            >
              <T>Disconnect</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </Dialog>
  );
}

function Service({
  environmentId,
  app,
  service,
  named,
  canWrite,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: ConnectedApp;
  readonly service: ConnectedAppService;
  readonly named: boolean;
  readonly canWrite: boolean;
}) {
  const m = useMessages();
  const signIn = useAtomCommand(serverEnvironment.signInToConnectedApp, QUIET);
  const removeAccount = useAtomCommand(serverEnvironment.removeConnectedAppAccount, QUIET);
  const action = useConnectedAppsAction(environmentId);
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState(0);
  /** How many accounts there were when a sign-in page opened. */
  const [waitingFrom, setWaitingFrom] = useState<number | null>(null);
  const { accounts } = service;
  const methods = connectedAppMethods(service.methods);
  const method = methods[chosen];
  const waiting = waitingFrom !== null && accounts.length <= waitingFrom;
  // The account a sign-in page was opened for has arrived.
  if (waitingFrom !== null && !waiting) {
    setWaitingFrom(null);
    setAdding(false);
  }
  const openPage = (account?: ConnectedAppAccount) =>
    void action
      .runAndOpen(() =>
        signIn({
          environmentId,
          input: { app: app.id, service: service.id, ...(account ? { account: account.id } : {}) },
        }),
      )
      .then((opened) => {
        if (opened) setWaitingFrom(account ? null : accounts.length);
      });

  return (
    <section className="flex flex-col gap-3">
      {named ? <h3 className="text-sm font-medium">{service.name}</h3> : null}
      {accounts.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border/50 rounded-xl border border-border/60 bg-card/40">
          {accounts.map((account) => (
            <li key={account.id} className="flex min-h-12 items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-sm wrap-anywhere">
                  {connectedAppAccountLabel(account.label, m)}
                </div>
                {account.works ? null : (
                  <div className="text-xs text-warning-foreground">
                    <T>It stopped working.</T>
                  </div>
                )}
              </div>
              {canWrite && !account.works ? (
                <Button size="xs" disabled={action.busy} onClick={() => openPage(account)}>
                  <T>Sign in again</T>
                </Button>
              ) : null}
              {canWrite && accounts.length > 1 ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(() =>
                      removeAccount({ environmentId, input: { account: account.id } }),
                    )
                  }
                >
                  <T>Sign out</T>
                </Button>
              ) : account.works ? (
                <CheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {canWrite && (adding || accounts.length === 0) ? (
        <>
          {method?.type === "key" ? (
            <KeyForm
              key={method.method}
              environmentId={environmentId}
              app={app.id}
              service={service.id}
              method={method}
              nameable={accounts.length > 0}
              onSaved={() => setAdding(false)}
            />
          ) : method?.type === "browser" ? (
            <div className="flex flex-col gap-2">
              <Button disabled={action.busy} onClick={() => openPage()}>
                <ExternalLinkIcon aria-hidden />
                {connectedAppMethodLabel(method, m)}
              </Button>
              {waiting || method.needsClient ? (
                <p
                  role={waiting ? "status" : undefined}
                  className="text-center text-xs text-balance text-muted-foreground"
                >
                  {waiting ? (
                    <T>Finish in your browser. This page changes once you’re signed in.</T>
                  ) : (
                    connectedAppMethodHint(method, m)
                  )}
                </p>
              ) : null}
            </div>
          ) : null}
          {methods.map((other, index) =>
            other === method ? null : (
              <Button
                key={other.type === "key" ? other.method : "browser"}
                size="sm"
                variant="ghost"
                disabled={action.busy}
                onClick={() => setChosen(index)}
              >
                <span className="truncate">{connectedAppMethodSwitch(other, m)}</span>
              </Button>
            ),
          )}
        </>
      ) : canWrite ? (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <T>Add another account</T>
        </Button>
      ) : null}
      {action.error === null ? null : <Failure message={action.error} />}
    </section>
  );
}

function KeyForm({
  environmentId,
  app,
  service,
  method,
  nameable,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: string;
  readonly service: string;
  readonly method: KeyMethod;
  /** Asks what to call the account, once there is another to confuse it with. */
  readonly nameable: boolean;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const saveKey = useAtomCommand(serverEnvironment.saveConnectedAppKey, QUIET);
  const { busy, error, run } = useConnectedAppsAction(environmentId);
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const [label, setLabel] = useState("");
  const only = method.fields.length === 1;
  const ready = connectedAppKeyReady(method, values);
  return (
    <form
      className="flex flex-col gap-4"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !ready) return;
        void run(() =>
          saveKey({
            environmentId,
            input: { app, service, method: method.method, fields: values, label },
          }),
        ).then((saved) => {
          if (saved !== null) onSaved();
        });
      }}
    >
      {method.fields.map(({ name, secret, required }) => {
        const Field = secret ? SecretInput : Input;
        return (
          <div key={name} className="grid gap-2">
            <Label htmlFor={`${id}-${name}`}>
              {only ? connectedAppMethodLabel(method, m) : connectedAppFieldLabel(name)}
            </Label>
            <Field
              id={`${id}-${name}`}
              autoComplete="off"
              spellCheck={false}
              placeholder={required ? "" : gt`Optional`}
              value={values[name] ?? ""}
              disabled={busy}
              onChange={(event) => setValues({ ...values, [name]: event.target.value })}
            />
          </div>
        );
      })}
      {nameable ? (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-label`}>
            <T>Account name</T>
          </Label>
          <Input
            id={`${id}-label`}
            autoComplete="off"
            maxLength={100}
            placeholder={gt`Work`}
            value={label}
            disabled={busy}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
      ) : null}
      {error === null ? null : <Failure message={error} />}
      <Button type="submit" disabled={busy || !ready}>
        {busy ? <T>Checking…</T> : <T>Connect</T>}
      </Button>
    </form>
  );
}
