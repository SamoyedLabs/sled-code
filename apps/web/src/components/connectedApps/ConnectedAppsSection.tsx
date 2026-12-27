import { useAtomValue } from "@effect/atom-react";
import {
  CONNECTED_APPS_PURPOSE,
  connectedAppsView,
  connectedAppSummary,
} from "@t3tools/client-runtime/connected-apps";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  PlusIcon,
  PowerIcon,
} from "lucide-react";
import { useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { useSearchableSetting } from "../settings/settingsSearch";
import { Button } from "../ui/button";
import { DiscoveryListRow } from "../ui/discovery-list";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { AddConnectedAppDialog } from "./AddConnectedAppDialog";
import { ConnectedAppDialog } from "./ConnectedAppDialog";
import { ConnectedAppIcon } from "./ConnectedAppIcon";
import { QUIET, useConnectedAppsAction } from "./useConnectedAppsAction";

/** The apps agents work with, such as Gmail and Linear, run by one of the user's machines. */
export function ConnectedAppsSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const status = useEnvironmentQuery(serverEnvironment.connectedApps({ environmentId, input: {} }));
  const view = status.data === null ? null : connectedAppsView(status.data, m);
  const list = useEnvironmentQuery(
    view?.usable === true
      ? serverEnvironment.connectedAppsList({ environmentId, input: {} })
      : null,
  );
  const canWrite = useAtomValue(
    serverEnvironment.setConnectedAppsEnabled.permissionAtom(environmentId),
  );
  const setEnabled = useAtomCommand(serverEnvironment.setConnectedAppsEnabled, QUIET);
  const openExecutor = useAtomCommand(serverEnvironment.openConnectedApps, QUIET);
  const { busy, error, run, runAndOpen } = useConnectedAppsAction(environmentId);
  const [dialog, setDialog] = useState<"add" | { readonly app: string } | null>(null);
  const apps = list.data?.apps;
  const opened =
    typeof dialog === "object" ? apps?.find(({ id }) => id === dialog?.app) : undefined;

  return (
    <SettingsSection
      {...setting("connected-apps")}
      description={m(CONNECTED_APPS_PURPOSE)}
      headerAction={
        canWrite && view !== null && (view.on || view.usable) ? (
          <div className="flex items-center gap-1">
            {view.usable ? (
              <Button size="xs" variant="outline" onClick={() => setDialog("add")}>
                <PlusIcon className="size-3" aria-hidden />
                <T>Add app</T>
              </Button>
            ) : null}
            {view.on ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`More options for connected apps`}
                    />
                  }
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem
                    disabled={busy || !view.usable}
                    onClick={() =>
                      void runAndOpen(() => openExecutor({ environmentId, input: {} }))
                    }
                  >
                    <ExternalLinkIcon />
                    <T>Open Executor</T>
                  </MenuItem>
                  <MenuItem
                    disabled={busy}
                    onClick={() =>
                      void run(() => setEnabled({ environmentId, input: { enabled: false } }))
                    }
                  >
                    <PowerIcon />
                    <T>Turn off</T>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            ) : null}
          </div>
        ) : null
      }
    >
      {view === null ? (
        <SettingsRow title={status.error ?? gt`Loading your apps…`} />
      ) : !view.usable ? (
        <SettingsRow
          title={view.on ? view.detail : gt`Connected apps are off`}
          description={view.on ? undefined : view.detail}
          control={
            canWrite && view.canChange && !view.on ? (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(() => setEnabled({ environmentId, input: { enabled: true } }))
                }
              >
                <T>Turn on</T>
              </Button>
            ) : null
          }
        />
      ) : apps === undefined ? (
        <SettingsRow title={list.error ?? gt`Loading your apps…`} />
      ) : apps.length === 0 ? (
        <SettingsRow
          title={gt`No apps yet.`}
          description={gt`Pick from more than a thousand, such as Gmail, GitHub and Notion.`}
          control={
            canWrite ? (
              <Button size="sm" onClick={() => setDialog("add")}>
                <T>Add your first app</T>
              </Button>
            ) : null
          }
        />
      ) : (
        apps.map((app) => {
          const summary = connectedAppSummary(app, m);
          return (
            <DiscoveryListRow
              key={app.id}
              icon={<ConnectedAppIcon icon={app.icon} />}
              title={app.name}
              description={
                <span className={summary.waiting ? "text-warning-foreground" : undefined}>
                  {summary.text}
                </span>
              }
              action={
                <ChevronRightIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100"
                />
              }
              onClick={() => setDialog({ app: app.id })}
            />
          );
        })
      )}
      {view?.usable === true ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">{view.detail}</p>
      ) : null}
      {error !== null ? (
        <p role="alert" className="px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {dialog === "add" ? (
        <AddConnectedAppDialog
          environmentId={environmentId}
          onAdded={(app) => setDialog({ app })}
          onClose={() => setDialog(null)}
        />
      ) : opened !== undefined ? (
        <ConnectedAppDialog
          environmentId={environmentId}
          app={opened}
          canWrite={canWrite}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </SettingsSection>
  );
}
