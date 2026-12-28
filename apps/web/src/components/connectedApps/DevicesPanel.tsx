import { useAtomValue } from "@effect/atom-react";
import { connectedAppsView } from "@t3tools/client-runtime/connected-apps";
import { machineSyncFailureMessage, syncedMachines } from "@t3tools/client-runtime/machine-sync";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { LaptopIcon, MonitorSmartphoneIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { PageEmptyState } from "../PageEmptyState";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Failure } from "./AppsPanel";
import { PageToolbar } from "./PageToolbar";
import { QUIET } from "./useConnectedAppsAction";

/** The machines that share keys, tools and apps. */
export function DevicesPanel({
  environmentId,
  leading,
}: {
  readonly environmentId: EnvironmentId;
  readonly leading: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(serverEnvironment.machineSync({ environmentId, input: {} }));
  const hasApps =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.connectedApps === true;
  const apps = useEnvironmentQuery(
    hasApps ? serverEnvironment.connectedApps({ environmentId, input: {} }) : null,
  );
  const canWrite = useAtomValue(serverEnvironment.setSavedKey.permissionAtom(environmentId));
  const setSyncedMachine = useAtomCommand(serverEnvironment.setSyncedMachine, QUIET);
  const [changing, setChanging] = useState<EnvironmentId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sync = query.data === null ? null : syncedMachines(query.data, m);
  const setup =
    query.data?.unavailable === "not_connected" ? (
      <Button render={<Link to="/settings/connections" />}>
        <T>Set up Sled Connect</T>
      </Button>
    ) : query.data?.unavailable === "relay_outdated" ? (
      <Button variant="outline" render={<Link to="/settings/connections" />}>
        <T>Open connections</T>
      </Button>
    ) : null;

  return (
    <>
      <PageToolbar leading={leading} />
      {error === null ? null : <Failure message={error} />}
      {sync === null ? (
        <div className="flex justify-center pt-24">
          {query.error === null ? <Spinner size="md" /> : <Failure message={query.error} />}
        </div>
      ) : sync.rows.length === 0 ? (
        <PageEmptyState
          className="pt-16"
          icon={<MonitorSmartphoneIcon />}
          title={<T>Use the same setup on every machine</T>}
          description={sync.notice ?? gt`Connect another machine to share with it.`}
        >
          {setup}
        </PageEmptyState>
      ) : (
        <>
          <p className="px-2 text-sm text-balance text-muted-foreground">
            <T>
              Machines you turn on share their keys, connected apps, MCP servers and skills. Website
              logins and cards stay where you saved them.
            </T>
          </p>
          <ul className="flex flex-col divide-y divide-border/50 rounded-xl border border-border/60 bg-card/40">
            {sync.rows.map((machine) => (
              <li
                key={machine.environmentId}
                className="flex min-h-14 items-center gap-3 px-4 py-2"
              >
                <LaptopIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium wrap-anywhere">{machine.label}</div>
                  {machine.detail === null ? null : (
                    <div className="text-xs text-muted-foreground">{machine.detail}</div>
                  )}
                </div>
                <Switch
                  checked={machine.synced}
                  disabled={!canWrite || !machine.canChange || changing !== null}
                  aria-label={gt`Share with ${{ machine: machine.label }}`}
                  onCheckedChange={(synced) => {
                    setChanging(machine.environmentId);
                    setError(null);
                    void setSyncedMachine({
                      environmentId,
                      input: { environmentId: machine.environmentId, synced },
                    })
                      .then((result) => {
                        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                          setError(machineSyncFailureMessage(squashAtomCommandFailure(result), m));
                        }
                      })
                      .finally(() => setChanging(null));
                  }}
                />
              </li>
            ))}
          </ul>
          <div className="flex flex-col items-start gap-3 px-2 text-sm text-muted-foreground">
            {[
              sync.notice,
              sync.summary,
              sync.skipped,
              sync.notice === null && apps.data !== null && apps.data.localOnly !== null
                ? connectedAppsView(apps.data, m).detail
                : null,
            ].map((line) => (line ? <p key={line}>{line}</p> : null))}
            {setup}
          </div>
        </>
      )}
    </>
  );
}
