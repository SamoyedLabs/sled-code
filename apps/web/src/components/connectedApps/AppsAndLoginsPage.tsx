import { useAtomValue } from "@effect/atom-react";
import { APPS_AND_LOGINS } from "@t3tools/client-runtime/connected-apps";
import { hasFeatureFlag } from "@t3tools/client-runtime/state/server";
import { T, useGT, useMessages, Var } from "gt-react";
import { KeyRoundIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironments, type EnvironmentPresentation } from "~/state/environments";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { SavedKeysSection, SyncedMachinesSection } from "../settings/MachineSyncSettings";
import { SecretProvidersSection } from "../settings/SecretsSettings";
import { SettingsPageContainer } from "../settings/settingsLayout";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ConnectedAppsSection } from "./ConnectedAppsSection";

/** Everything agents sign in with: connected apps, saved keys, vaults, and the machines that share them. */
export function AppsAndLoginsPage() {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const local = useAtomValue(localEnvironmentIdAtom);
  const [picked, setPicked] = useState<string | null>(null);
  const online = environments.filter(
    ({ connection, serverConfig }) => connection.phase === "connected" && serverConfig !== null,
  );
  const environment =
    online.find(({ environmentId }) => environmentId === picked) ??
    online.find(({ environmentId }) => environmentId === local) ??
    online[0];
  return (
    <SidebarInset
      {...workspaceAreaProps("apps", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron}>
        <WorkspaceBreadcrumb ariaLabel={m(APPS_AND_LOGINS)} className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">{m(APPS_AND_LOGINS)}</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {environment !== undefined && online.length > 1 ? (
          <div className="w-44 shrink-0 [-webkit-app-region:no-drag]">
            <Select
              value={environment.environmentId}
              onValueChange={(next) => setPicked(next as string)}
            >
              <SelectTrigger size="sm" aria-label={gt`Machine`}>
                <SelectValue>
                  <span className="truncate">{environment.label}</span>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {online.map(({ environmentId, label }) => (
                  <SelectItem key={environmentId} value={environmentId}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}
      </WorkspacePageHeader>
      {environment === undefined ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <KeyRoundIcon />
            </EmptyMedia>
            <EmptyTitle>
              <T>No machine is connected</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Your apps and logins live on your machines. Connect one to see them.</T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <SettingsPageContainer>
          <Sections key={environment.environmentId} environment={environment} />
        </SettingsPageContainer>
      )}
    </SidebarInset>
  );
}

function Sections({ environment }: { readonly environment: EnvironmentPresentation }) {
  const { environmentId, serverConfig, label } = environment;
  const { connectedApps, machineSync } = serverConfig?.environment.capabilities ?? {};
  return (
    <>
      {connectedApps === true ? (
        <ConnectedAppsSection environmentId={environmentId} />
      ) : (
        <p className="text-sm text-muted-foreground">
          <T>
            Update Sled Code on <Var>{label}</Var> to use connected apps there.
          </T>
        </p>
      )}
      {machineSync === true ? <SavedKeysSection environmentId={environmentId} /> : null}
      {hasFeatureFlag(serverConfig, "secretProviders") &&
      serverConfig?.secretProviderSettings === true ? (
        <SecretProvidersSection environment={environment} />
      ) : null}
      {machineSync === true ? <SyncedMachinesSection environmentId={environmentId} /> : null}
    </>
  );
}
