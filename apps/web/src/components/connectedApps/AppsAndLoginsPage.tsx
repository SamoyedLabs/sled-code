import { useAtomValue } from "@effect/atom-react";
import { APPS_AND_LOGINS } from "@t3tools/client-runtime/connected-apps";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { BlocksIcon, KeyRoundIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironments } from "~/state/environments";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { PageEmptyState } from "../PageEmptyState";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { AppsPanel } from "./AppsPanel";
import { DevicesPanel } from "./DevicesPanel";
import { PageToolbar } from "./PageToolbar";
import { PasswordsPanel } from "./PasswordsPanel";

export const APPS_TABS = ["apps", "passwords", "devices"] as const;
export type AppsTab = (typeof APPS_TABS)[number];

/** Everything agents sign in with, and the machines that share it. */
export function AppsAndLoginsPage() {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const local = useAtomValue(localEnvironmentIdAtom);
  const { tab = "apps" } = useSearch({ from: "/_chat/apps" });
  const navigate = useNavigate();
  const [picked, setPicked] = useState<string | null>(null);
  const online = environments.filter(
    ({ connection, serverConfig }) => connection.phase === "connected" && serverConfig !== null,
  );
  const environment =
    online.find(({ environmentId }) => environmentId === picked) ??
    online.find(({ environmentId }) => environmentId === local) ??
    online[0];
  const { connectedApps, machineSync } = environment?.serverConfig?.environment.capabilities ?? {};

  const tabs = (
    <ToggleGroup
      aria-label={gt`What to show`}
      size="sm"
      value={[tab]}
      onValueChange={([next]) => {
        if (next === undefined) return;
        void navigate({ to: "/apps", search: { tab: next as AppsTab }, replace: true });
      }}
    >
      <Toggle value="apps">
        <span className="px-1.5">
          <T>Apps</T>
        </span>
      </Toggle>
      <Toggle value="passwords">
        <span className="px-1.5">
          <T>Passwords</T>
        </span>
      </Toggle>
      <Toggle value="devices">
        <span className="px-1.5">
          <T>Devices</T>
        </span>
      </Toggle>
    </ToggleGroup>
  );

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
      <ScrollArea className="min-h-0 flex-1">
        <WorkspacePageContainer>
          {environment === undefined ? (
            <PageEmptyState
              className="pt-24"
              icon={<KeyRoundIcon />}
              title={<T>No machine is connected</T>}
              description={
                <T>Your apps and passwords live on your machines. Connect one to see them.</T>
              }
            />
          ) : tab === "passwords" ? (
            <PasswordsPanel
              key={environment.environmentId}
              environmentId={environment.environmentId}
              leading={tabs}
            />
          ) : (tab === "apps" ? connectedApps : machineSync) !== true ? (
            <>
              <PageToolbar leading={tabs} />
              <PageEmptyState
                className="pt-24"
                icon={<BlocksIcon />}
                title={
                  <T>
                    Update Sled Code on <Var>{environment.label}</Var>
                  </T>
                }
                description={<T>Its version is too old for this.</T>}
              />
            </>
          ) : tab === "apps" ? (
            <AppsPanel
              key={environment.environmentId}
              environmentId={environment.environmentId}
              leading={tabs}
            />
          ) : (
            <DevicesPanel
              key={environment.environmentId}
              environmentId={environment.environmentId}
              leading={tabs}
            />
          )}
        </WorkspacePageContainer>
      </ScrollArea>
    </SidebarInset>
  );
}
