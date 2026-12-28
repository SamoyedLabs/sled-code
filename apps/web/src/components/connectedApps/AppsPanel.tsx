import { useAtomValue } from "@effect/atom-react";
import {
  CONNECTED_APPS_PURPOSE,
  connectedAppGroups,
  connectedAppsView,
  connectedAppSummary,
} from "@t3tools/client-runtime/connected-apps";
import type { ConnectedAppOffer, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { BlocksIcon, EllipsisIcon, ExternalLinkIcon, PowerIcon } from "lucide-react";
import { useDeferredValue, useState, type ReactNode } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { PageEmptyState } from "../PageEmptyState";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { ConnectAppDialog } from "./ConnectAppDialog";
import { ConnectedAppIcon } from "./ConnectedAppIcon";
import { EntryList, EntryRow } from "./EntryRow";
import { PageSearch, PageToolbar } from "./PageToolbar";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction";

/** The apps agents work with, such as Gmail and Linear, and those that can be connected. */
export function AppsPanel({
  environmentId,
  leading,
}: {
  readonly environmentId: EnvironmentId;
  readonly leading: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const status = useEnvironmentQuery(serverEnvironment.connectedApps({ environmentId, input: {} }));
  const view = status.data === null ? null : connectedAppsView(status.data, m);
  const usable = view?.usable === true;
  const [query, setQuery] = useState("");
  const searched = useDeferredValue(query.trim());
  const list = useEnvironmentQuery(
    usable ? serverEnvironment.connectedAppsList({ environmentId, input: {} }) : null,
  );
  const found = useEnvironmentQuery(
    usable
      ? serverEnvironment.connectedAppsSearch({ environmentId, input: { query: searched } })
      : null,
  );
  // The last matches stay up while the next ones load.
  const [shown, setShown] = useState(found.data);
  if (found.data !== null && found.data !== shown) setShown(found.data);
  const canWrite = useAtomValue(
    serverEnvironment.setConnectedAppsEnabled.permissionAtom(environmentId),
  );
  const setEnabled = useAtomCommand(serverEnvironment.setConnectedAppsEnabled, QUIET);
  const openExecutor = useAtomCommand(serverEnvironment.openConnectedApps, QUIET);
  const addApp = useAtomCommand(serverEnvironment.addConnectedApp, QUIET);
  const service = useConnectedAppsAction(environmentId);
  const adding = useConnectedAppsAction(environmentId);
  const [open, setOpen] = useState<ConnectedAppOffer | null>(null);

  if (view === null || !view.usable) {
    return (
      <>
        <PageToolbar leading={leading} />
        <PageEmptyState
          className="pt-24"
          icon={<BlocksIcon />}
          title={<T>Connect your apps</T>}
          description={m(CONNECTED_APPS_PURPOSE)}
        >
          <div className="flex flex-col items-center gap-3">
            {view === null ? (
              status.error === null ? (
                <Spinner size="md" />
              ) : (
                <Failure message={status.error} />
              )
            ) : (
              <>
                {canWrite && view.canChange && !view.on ? (
                  <Button
                    disabled={service.busy}
                    onClick={() =>
                      void service.run(() =>
                        setEnabled({ environmentId, input: { enabled: true } }),
                      )
                    }
                  >
                    <T>Turn on</T>
                  </Button>
                ) : null}
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  {view.on ? <Spinner size="xs" /> : null}
                  {view.detail}
                </p>
              </>
            )}
            {service.error === null ? null : <Failure message={service.error} />}
          </div>
        </PageEmptyState>
      </>
    );
  }

  const apps = list.data?.apps ?? [];
  const groups = connectedAppGroups(apps, shown?.apps ?? [], query);
  const more = shown === null ? 0 : shown.total - shown.apps.length;
  const loading = list.data === null || shown === null;
  const start = (offer: ConnectedAppOffer) => {
    setOpen(offer);
    if (offer.app !== null) return;
    void adding
      .run(() => addApp({ environmentId, input: { id: offer.id } }))
      .then((added) => {
        if (added === null) return;
        setOpen((current) =>
          current?.id === offer.id ? { ...offer, app: added.value.app } : current,
        );
      });
  };

  return (
    <>
      <PageToolbar leading={leading}>
        <PageSearch label={gt`Search apps`} value={query} onChange={setQuery} />
        {canWrite && view.on ? (
          <Menu>
            <MenuTrigger
              render={
                <Button size="icon-sm" variant="ghost" aria-label={gt`More options for apps`} />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem
                disabled={service.busy}
                onClick={() =>
                  void service.runAndOpen(() => openExecutor({ environmentId, input: {} }))
                }
              >
                <ExternalLinkIcon />
                <T>Advanced settings</T>
              </MenuItem>
              <MenuItem
                disabled={service.busy}
                onClick={() =>
                  void service.run(() => setEnabled({ environmentId, input: { enabled: false } }))
                }
              >
                <PowerIcon />
                <T>Turn off apps</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : null}
      </PageToolbar>
      {service.error === null ? null : <Failure message={service.error} />}
      {loading ? (
        <div className="flex justify-center pt-24">
          {(list.error ?? found.error) ? (
            <Failure message={(list.error ?? found.error)!} />
          ) : (
            <Spinner size="md" />
          )}
        </div>
      ) : (
        <>
          {groups.connected.length > 0 ? (
            <EntryList title={<T>Connected</T>}>
              {groups.connected.map((app) => {
                const summary = connectedAppSummary(app, m);
                return (
                  <EntryRow
                    key={app.id}
                    icon={<ConnectedAppIcon icon={app.icon} />}
                    title={app.name}
                    detail={summary.text}
                    warn={summary.broken}
                    onClick={() =>
                      start({
                        id: app.id,
                        name: app.name,
                        description: app.description ?? "",
                        icon: app.icon,
                        app: app.id,
                      })
                    }
                  />
                );
              })}
            </EntryList>
          ) : searched === "" ? (
            <p className="px-2 text-sm text-muted-foreground">{m(CONNECTED_APPS_PURPOSE)}</p>
          ) : null}
          {groups.available.length > 0 ? (
            <EntryList
              title={
                groups.connected.length > 0 ? (
                  searched === "" ? (
                    <T>Popular</T>
                  ) : (
                    <T>Available</T>
                  )
                ) : undefined
              }
            >
              {groups.available.map((offer) => (
                <EntryRow
                  key={offer.id}
                  icon={<ConnectedAppIcon icon={offer.icon} />}
                  title={offer.name}
                  detail={offer.description}
                  repeats
                  onClick={canWrite ? () => start(offer) : undefined}
                  action={
                    canWrite ? (
                      <Button
                        size="xs"
                        variant="outline"
                        aria-label={gt`Connect ${{ app: offer.name }}`}
                        onClick={() => start(offer)}
                      >
                        <T>Connect</T>
                      </Button>
                    ) : undefined
                  }
                />
              ))}
            </EntryList>
          ) : groups.connected.length === 0 ? (
            <p className="pt-16 text-center text-sm text-muted-foreground">
              <T>
                No app matches “<Var>{searched}</Var>”.
              </T>
            </p>
          ) : null}
          {more > 0 ? (
            <p className="text-center text-xs text-muted-foreground">
              <T>
                <Var>{more.toLocaleString()}</Var> more apps. Search to find them.
              </T>
            </p>
          ) : null}
        </>
      )}
      {open === null ? null : (
        <ConnectAppDialog
          key={open.id}
          environmentId={environmentId}
          offer={open}
          app={apps.find(({ id }) => id === open.app)}
          canWrite={canWrite}
          failure={adding.error}
          onRetry={() => start(open)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

export function Failure({ message }: { readonly message: string }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}
