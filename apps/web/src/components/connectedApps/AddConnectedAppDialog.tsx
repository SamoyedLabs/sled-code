import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, SearchIcon } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Spinner } from "../ui/spinner";
import { ConnectedAppIcon } from "./ConnectedAppIcon";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction";

/** Search over every app that can be added. */
export function AddConnectedAppDialog({
  environmentId,
  onAdded,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly onAdded: (app: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const searched = useDeferredValue(query.trim());
  const found = useEnvironmentQuery(
    serverEnvironment.connectedAppsSearch({ environmentId, input: { query: searched } }),
  );
  // The last matches stay up while the next ones load.
  const [shown, setShown] = useState(found.data);
  if (found.data !== null && found.data !== shown) setShown(found.data);
  const addApp = useAtomCommand(serverEnvironment.addConnectedApp, QUIET);
  const { busy, error, run } = useConnectedAppsAction(environmentId);
  const [adding, setAdding] = useState<string | null>(null);
  const more = shown === null ? 0 : shown.total - shown.apps.length;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="h-160 max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Add an app</T>
          </DialogTitle>
          <DialogDescription>
            <T>Your agents can use it as soon as you sign in.</T>
          </DialogDescription>
          <InputGroup className="mt-2">
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              autoFocus
              aria-label={gt`Search apps`}
              placeholder={gt`Search apps`}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </InputGroup>
          {error !== null ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          {shown === null ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              {found.error ?? <Spinner size="md" />}
            </p>
          ) : shown.apps.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>No app matches this search.</T>
            </p>
          ) : (
            <ul className="-mx-2 grid gap-1">
              {shown.apps.map((app) => (
                <li key={app.id} className="flex items-center gap-3 rounded-lg p-2">
                  <ConnectedAppIcon icon={app.icon} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{app.name}</div>
                    <div className="line-clamp-2 text-xs text-muted-foreground">
                      {app.description}
                    </div>
                  </div>
                  {app.added ? (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <CheckIcon aria-hidden className="size-3.5" />
                      <T>Added</T>
                    </span>
                  ) : (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      aria-label={gt`Add ${{ app: app.name }}`}
                      onClick={() => {
                        setAdding(app.id);
                        void run(() => addApp({ environmentId, input: { id: app.id } })).then(
                          (added) => {
                            setAdding(null);
                            if (added !== null) onAdded(added.value.app);
                          },
                        );
                      }}
                    >
                      {adding === app.id ? <Spinner size="xs" /> : null}
                      <T>Add</T>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {more > 0 ? (
            <p className="text-center text-xs text-muted-foreground">
              <T>
                <Var>{more.toLocaleString()}</Var> more. Search to find them.
              </T>
            </p>
          ) : null}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
