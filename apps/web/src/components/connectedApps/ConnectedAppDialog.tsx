import {
  connectedAppAccountLabel,
  connectedAppFieldLabel,
  connectedAppKeyReady,
  connectedAppMethodHint,
  connectedAppMethodLabel,
} from "@t3tools/client-runtime/connected-apps";
import type {
  ConnectedApp,
  ConnectedAppAccount,
  ConnectedAppService,
  ConnectedAppSignInMethod,
  EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { ExternalLinkIcon, KeyRoundIcon } from "lucide-react";
import { Fragment, useId, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SecretInput } from "../settings/SecretInput";
import { SettingsGroup } from "../settings/SettingsGroup";
import { SettingsRow } from "../settings/settingsLayout";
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
import { ConnectedAppIcon } from "./ConnectedAppIcon";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction";

type KeyMethod = Extract<ConnectedAppSignInMethod, { type: "key" }>;

/** One app: its accounts, ways to sign in, and removing it. */
export function ConnectedAppDialog({
  environmentId,
  app,
  canWrite,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: ConnectedApp;
  readonly canWrite: boolean;
  readonly onClose: () => void;
}) {
  const removeApp = useAtomCommand(serverEnvironment.removeConnectedApp, QUIET);
  const action = useConnectedAppsAction(environmentId);
  const [removing, setRemoving] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <ConnectedAppIcon icon={app.icon} />
            <DialogTitle>{app.name}</DialogTitle>
          </div>
          {app.description ? <DialogDescription>{app.description}</DialogDescription> : null}
        </DialogHeader>
        <DialogPanel>
          {app.services.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>This app needs no account. Your agents can use it now.</T>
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
          )}
          {action.error !== null ? <Failure message={action.error} /> : null}
        </DialogPanel>
        <DialogFooter>
          {canWrite ? (
            <Button
              className="sm:me-auto"
              size="sm"
              variant="ghost"
              disabled={action.busy}
              onClick={() => setRemoving(true)}
            >
              <T>Remove app</T>
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={onClose}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Remove <Var>{app.name}</Var>?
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
                void action
                  .run(() => removeApp({ environmentId, input: { app: app.id } }))
                  .then((removed) => {
                    if (removed !== null) onClose();
                  });
              }}
            >
              <T>Remove app</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </Dialog>
  );
}

function Failure({ message }: { readonly message: string }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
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
  const [chosen, setChosen] = useState<string | null>(null);
  /** How many accounts there were when a sign-in page opened. */
  const [waitingFrom, setWaitingFrom] = useState<number | null>(null);
  const { accounts, methods } = service;
  const waiting = waitingFrom !== null && accounts.length <= waitingFrom;
  const choosing = canWrite && (adding || accounts.length === 0);
  const keyMethod = methods.find(
    (method): method is KeyMethod =>
      method.type === "key" && (method.method === chosen || methods.length === 1),
  );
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
    <section className="space-y-3">
      {named ? <h3 className="text-sm font-medium">{service.name}</h3> : null}
      {accounts.length > 0 ? (
        <SettingsGroup>
          {accounts.map((account) => (
            <SettingsRow
              key={account.id}
              title={
                <span className="wrap-anywhere">{connectedAppAccountLabel(account.label, m)}</span>
              }
              description={
                account.works ? undefined : (
                  <span className="text-warning-foreground">
                    <T>It stopped working. Sign in again.</T>
                  </span>
                )
              }
              control={
                canWrite ? (
                  <div className="flex items-center gap-1">
                    {account.works ? null : (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={action.busy}
                        onClick={() => openPage(account)}
                      >
                        <T>Sign in again</T>
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={action.busy}
                      onClick={() =>
                        void action.run(() =>
                          removeAccount({ environmentId, input: { account: account.id } }),
                        )
                      }
                    >
                      <T>Sign out</T>
                    </Button>
                  </div>
                ) : null
              }
            />
          ))}
        </SettingsGroup>
      ) : null}
      {waiting ? (
        <p className="text-sm text-muted-foreground">
          <T>Finish in your browser. The account shows up here once you’re signed in.</T>
        </p>
      ) : null}
      {choosing ? (
        <>
          {methods.length > 1 || methods[0]?.type === "browser" ? (
            <div className="grid gap-2">
              {methods.map((method) =>
                method.type === "browser" ? (
                  <Fragment key="browser">
                    <Button variant="outline" disabled={action.busy} onClick={() => openPage()}>
                      <ExternalLinkIcon aria-hidden />
                      {connectedAppMethodLabel(method, m)}
                    </Button>
                    {method.needsClient ? (
                      <p className="text-center text-xs text-muted-foreground">
                        {connectedAppMethodHint(method, m)}
                      </p>
                    ) : null}
                  </Fragment>
                ) : (
                  <Button
                    key={method.method}
                    variant={method === keyMethod ? "secondary" : "outline"}
                    aria-pressed={method === keyMethod}
                    disabled={action.busy}
                    onClick={() => setChosen(method.method)}
                  >
                    <KeyRoundIcon aria-hidden />
                    <span className="truncate">{connectedAppMethodLabel(method, m)}</span>
                  </Button>
                ),
              )}
            </div>
          ) : null}
          {keyMethod !== undefined ? (
            <KeyForm
              key={keyMethod.method}
              environmentId={environmentId}
              app={app.id}
              service={service.id}
              method={keyMethod}
              nameable={accounts.length > 0}
              onSaved={() => {
                setAdding(false);
                setChosen(null);
              }}
            />
          ) : null}
        </>
      ) : canWrite ? (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <T>Add another account</T>
        </Button>
      ) : null}
      {action.error !== null ? <Failure message={action.error} /> : null}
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
      className="grid gap-4"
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
        const hint = required ? undefined : gt`Optional`;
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
              placeholder={hint ?? ""}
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
      {error !== null ? <Failure message={error} /> : null}
      <Button type="submit" size="sm" className="justify-self-end" disabled={busy || !ready}>
        {busy ? <T>Checking…</T> : <T>Save</T>}
      </Button>
    </form>
  );
}
