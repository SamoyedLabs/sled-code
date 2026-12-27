import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { formatRelativeTimeSentence, openedAgo } from "@t3tools/client-runtime/relative-time";
import { desktopSetupCopy } from "@t3tools/client-runtime/remote-desktop/copy";
import { Link } from "@tanstack/react-router";
import {
  EllipsisIcon,
  ImageOffIcon,
  MonitorIcon,
  PanelTopIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useContext, useState } from "react";
import { EnvironmentMachineIcon } from "~/components/EnvironmentMachineIcon";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import {
  useEnvironmentMachine,
  useEnvironments,
  type EnvironmentPresentation,
} from "~/state/environments";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { cn } from "~/lib/utils";
import { remoteDesktopCommands } from "./commands";
import { openDesktopPopout } from "./DesktopPopoutHost";
import { DesktopScreen, type DesktopView } from "./DesktopScreen";
import { useDesktopPreview } from "./preferences";

/** The computers this device can control, each as its screen now or the last picture seen of it. */
export function RemoteDesktopPage() {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const { environments } = useEnvironments();
  const local = useAtomValue(localEnvironmentIdAtom);
  const [view, setView] = useState<DesktopView | null>(null);
  const others = environments.filter(
    ({ environmentId }) => !window.desktopBridge || environmentId !== local,
  );
  const online = others.filter(isOnline);
  const refresh = () => {
    for (const { environmentId } of online)
      registry.refresh(remoteDesktopCommands.hostAtom(environmentId));
  };
  return (
    <SidebarInset
      {...workspaceAreaProps("remote-desktop", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {view ? (
        <DesktopScreen view={view} fill onClose={() => setView(null)} />
      ) : (
        <>
          <WorkspacePageHeader electron={isElectron}>
            <WorkspaceBreadcrumb ariaLabel={gt`Remote Desktop`} className="flex-1">
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">{gt`Remote Desktop`}</h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <div className="flex items-center gap-1 [-webkit-app-region:no-drag]">
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Refresh pictures`}
                    onClick={refresh}
                  />
                }
                label={gt`Refresh pictures`}
                side="bottom"
              >
                <RefreshCwIcon />
              </SharedTooltipTrigger>
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Add a computer`}
                    render={<Link to="/settings/connections" />}
                  />
                }
                label={gt`Add a computer`}
                side="bottom"
              >
                <PlusIcon />
              </SharedTooltipTrigger>
            </div>
          </WorkspacePageHeader>
          <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto pt-2 pr-(--workspace-gutter-end) pb-8 pl-(--workspace-gutter-start)">
            {/* One computer gets the whole page, as tall as fits. Counted in CSS: a computer without a grant renders nothing. */}
            <div className="peer grid gap-x-6 gap-y-8 empty:hidden @2xl:has-[>:nth-child(2)]:grid-cols-2 @6xl:has-[>:nth-child(5)]:grid-cols-3 [&>:only-child]:max-w-[calc((100dvh-10rem)*16/9)]">
              {[...online, ...others.filter((computer) => !isOnline(computer))].map(
                (environment) => (
                  <Computer
                    key={environment.environmentId}
                    environment={environment}
                    onOpenHere={setView}
                  />
                ),
              )}
            </div>
            <div className="hidden flex-1 peer-empty:flex">
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MonitorIcon />
                  </EmptyMedia>
                  <EmptyTitle>{gt`No computers yet`}</EmptyTitle>
                  <EmptyDescription>{gt`Turn on Remote Desktop in Sled’s settings on your computer, and allow this device to control it.`}</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="outline" render={<Link to="/settings/connections" />}>
                    {gt`Open Environments`}
                  </Button>
                </EmptyContent>
              </Empty>
            </div>
          </div>
        </>
      )}
    </SidebarInset>
  );
}

const isOnline = ({ connection }: EnvironmentPresentation) => connection.phase === "connected";

function Computer({
  environment,
  onOpenHere,
}: {
  readonly environment: EnvironmentPresentation;
  readonly onOpenHere: (view: DesktopView) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, label } = environment;
  const machine = useEnvironmentMachine(environmentId);
  const allowed = useAtomValue(remoteDesktopCommands.start.permissionAtom(environmentId));
  const [preview, setPreview] = useDesktopPreview(environmentId);
  const hostAtom = remoteDesktopCommands.hostAtom(environmentId);
  const result = useAtomValue(hostAtom);
  const refresh = useAtomRefresh(hostAtom);
  const host = AsyncResult.getOrElse(result, () => null);
  const now = host?.still;
  // A session that ended since then left a newer picture.
  const still = now && (!preview || now.at > preview.at) ? now : null;
  const picture = still ? `data:image/jpeg;base64,${still.jpeg}` : preview?.picture;
  const connected = isOnline(environment);
  if (!allowed && (connected || !preview)) return null;
  const online = allowed && connected;
  const setup = online ? (host?.setup ?? null) : null;
  const usable = online && !setup;
  const view = { environmentId, label };
  const connect = async () => {
    // Phones and tablets have no windows, and a browser can refuse one.
    const windowed =
      !window.matchMedia("(pointer: coarse)").matches && (await openDesktopPopout(view));
    if (!windowed) onOpenHere(view);
  };
  return (
    <div className="min-w-0">
      {/* The same action as the Connect button, so the keyboard and screen readers skip it. */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        disabled={!usable}
        onClick={() => void connect()}
        className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl bg-foreground/6 shadow-sm outline-none transition-shadow after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-foreground/10 after:ring-inset enabled:cursor-pointer enabled:hover:shadow-lg motion-reduce:transition-none"
      >
        {picture && !setup ? (
          <img
            src={picture}
            alt=""
            className={cn(
              "absolute inset-0 size-full object-cover",
              !online && "opacity-40 grayscale",
            )}
          />
        ) : (
          <span className="flex flex-col items-center gap-2 px-4 text-center text-sm text-muted-foreground">
            <EnvironmentMachineIcon kind={machine} className="size-14" strokeWidth={1} />
            {setup
              ? m(desktopSetupCopy[setup].help)
              : !result.waiting && gt`No picture. It may be locked or asleep.`}
          </span>
        )}
      </button>
      <div className="mt-3 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium">{label}</span>
            <span
              aria-hidden
              className={cn(
                "size-2 shrink-0 rounded-full",
                setup ? "bg-warning" : online ? "bg-success" : "bg-muted-foreground/50",
              )}
            />
          </div>
          <div className="truncate text-sm text-muted-foreground">
            {[
              setup ? m(desktopSetupCopy[setup].status) : online ? gt`Online` : gt`Offline`,
              !setup && preview && formatRelativeTimeSentence(preview.at, openedAgo, m),
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={gt`More options for ${{ label }}`}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem disabled={!usable} onClick={() => onOpenHere(view)}>
                <PanelTopIcon />
                {gt`Open on this page`}
              </MenuItem>
              <MenuItem disabled={!preview || !!still} onClick={() => setPreview(null)}>
                <ImageOffIcon />
                {gt`Remove picture`}
              </MenuItem>
            </MenuPopup>
          </Menu>
          {setup ? (
            <Button variant="outline" disabled={result.waiting} onClick={refresh}>
              {gt`Check again`}
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={!usable}
              aria-label={gt`Connect to ${{ label }}`}
              onClick={() => void connect()}
            >
              {gt`Connect`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
