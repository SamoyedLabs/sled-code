import { desktopQualities, desktopSourceKind } from "@t3tools/client-runtime/remote-desktop/copy";
import { findDesktopSource } from "@t3tools/client-runtime/remote-desktop/preferences";
import type { DesktopSource } from "@t3tools/client-runtime/remote-desktop/session";
import type { RemoteDesktopQuality, RemoteDesktopSource } from "@t3tools/contracts/remoteDesktop";
import { useGT, useMessages } from "gt-react";
import {
  AppWindowIcon,
  ArrowUpDownIcon,
  ClipboardCopyIcon,
  ClipboardPasteIcon,
  FileDownIcon,
  FileUpIcon,
  KeyboardIcon,
  MaximizeIcon,
  MinimizeIcon,
  MonitorIcon,
  PictureInPicture2Icon,
  SlidersHorizontalIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

/** The name and state of a running desktop, and everything that can be done with it. */
export function DesktopToolbar(props: {
  readonly className?: string;
  readonly title: string;
  readonly status: string | null;
  /** How the computer is reached: shown while there is room and nothing else to say. */
  readonly route: string | null;
  readonly tone: "good" | "relayed" | "waiting";
  readonly connected: boolean;
  /** A file or clipboard is on its way. */
  readonly busy: boolean;
  readonly clipboard: boolean;
  readonly sound: boolean;
  readonly typing: boolean;
  readonly quality: RemoteDesktopQuality;
  readonly selected: RemoteDesktopSource | undefined;
  readonly loadSources: () => Promise<DesktopSource[]>;
  readonly onSource: (source: DesktopSource) => void;
  readonly onQuality: (quality: RemoteDesktopQuality) => void;
  readonly onSound: () => void;
  readonly onTyping: () => void;
  readonly onClipboard: (direction: "send" | "receive") => void;
  readonly onSend: () => void;
  readonly onReceive: () => void;
  readonly onPictureInPicture: (() => void) | undefined;
  readonly isFullscreen: boolean;
  readonly onFullscreen: (() => void) | undefined;
  readonly onClose: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { busy, connected } = props;
  return (
    <div className={cn("flex items-center gap-x-3", props.className)}>
      <div className="flex min-w-0 grow basis-40 items-center gap-2 text-sm">
        <span
          aria-hidden
          className={cn(
            "size-2 shrink-0 rounded-full",
            props.tone === "good"
              ? "bg-success"
              : props.tone === "relayed"
                ? "bg-warning"
                : "bg-muted-foreground/50",
          )}
        />
        <div
          className={cn(
            "flex h-5 min-w-0 flex-1 gap-x-2 overflow-hidden",
            // Without room the route wraps out of sight, before the name is cut short.
            !props.status && "flex-wrap",
          )}
        >
          <span className="truncate font-medium">{props.title}</span>
          {props.status ? (
            <span role="status" className="max-w-2/3 shrink-0 truncate text-muted-foreground">
              {props.status}
            </span>
          ) : (
            <span className="shrink-0 text-muted-foreground tabular-nums">{props.route}</span>
          )}
        </div>
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-0.5">
        {connected && (
          <>
            <SourceMenu
              selected={props.selected}
              load={props.loadSources}
              onSelect={props.onSource}
            />
            <ToolButton
              label={props.sound ? gt`Mute` : gt`Play audio`}
              pressed={props.sound}
              onClick={props.onSound}
            >
              {props.sound ? <Volume2Icon /> : <VolumeXIcon />}
            </ToolButton>
            <Menu>
              <ToolMenuTrigger label={gt`Send and get`}>
                <ArrowUpDownIcon />
              </ToolMenuTrigger>
              <MenuPopup align="end">
                {props.clipboard && (
                  <>
                    <MenuItem disabled={busy} onClick={() => props.onClipboard("send")}>
                      <ClipboardPasteIcon />
                      {gt`Send clipboard`}
                    </MenuItem>
                    <MenuItem disabled={busy} onClick={() => props.onClipboard("receive")}>
                      <ClipboardCopyIcon />
                      {gt`Get clipboard`}
                    </MenuItem>
                    <MenuSeparator />
                  </>
                )}
                <MenuItem disabled={busy} onClick={props.onSend}>
                  <FileUpIcon />
                  {gt`Send files…`}
                </MenuItem>
                <MenuItem disabled={busy} onClick={props.onReceive}>
                  <FileDownIcon />
                  {gt`Get copied file`}
                </MenuItem>
              </MenuPopup>
            </Menu>
            <Menu>
              <ToolMenuTrigger label={gt`Options`}>
                <SlidersHorizontalIcon />
              </ToolMenuTrigger>
              <MenuPopup align="end">
                <MenuRadioGroup value={props.quality} onValueChange={props.onQuality}>
                  <MenuGroupLabel>{gt`Picture`}</MenuGroupLabel>
                  {desktopQualities.map(({ value, label }) => (
                    <MenuRadioItem key={value} value={value}>
                      <span className="flex items-center justify-between gap-4">
                        {m(label)}
                        <MenuRadioItemIndicator />
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
                <MenuSeparator />
                <MenuItem onClick={props.onTyping}>
                  <KeyboardIcon />
                  {props.typing ? gt`Hide text box` : gt`Type with a text box`}
                </MenuItem>
                {props.onPictureInPicture && (
                  <MenuItem onClick={props.onPictureInPicture}>
                    <PictureInPicture2Icon />
                    {gt`Picture in Picture`}
                  </MenuItem>
                )}
              </MenuPopup>
            </Menu>
            {props.onFullscreen && (
              <ToolButton
                label={props.isFullscreen ? gt`Exit full screen` : gt`Full screen`}
                onClick={props.onFullscreen}
              >
                {props.isFullscreen ? <MinimizeIcon /> : <MaximizeIcon />}
              </ToolButton>
            )}
          </>
        )}
        {props.onClose && (
          <ToolButton label={gt`Disconnect`} onClick={props.onClose}>
            <XIcon />
          </ToolButton>
        )}
      </div>
    </div>
  );
}

function SourceMenu({
  selected,
  load,
  onSelect,
}: {
  readonly selected: RemoteDesktopSource | undefined;
  readonly load: () => Promise<DesktopSource[]>;
  readonly onSelect: (source: DesktopSource) => void;
}) {
  const gt = useGT();
  const [sources, setSources] = useState<DesktopSource[] | null>(null);
  const current =
    sources &&
    ((selected && findDesktopSource(sources, selected)) ??
      sources.find(({ id }) => desktopSourceKind(id) !== "window"));
  const windows = sources?.filter(({ id }) => desktopSourceKind(id) === "window") ?? [];
  const displays = sources?.filter(({ id }) => desktopSourceKind(id) !== "window") ?? [];
  const row = (source: DesktopSource) => (
    <MenuRadioItem key={source.id} value={source.id}>
      <span className="flex max-w-80 items-center gap-2">
        {desktopSourceKind(source.id) === "window" ? <AppWindowIcon /> : <MonitorIcon />}
        <span className="min-w-0 flex-1 truncate">
          {source.id === "virtual" ? gt`This screen` : source.label}
        </span>
        <MenuRadioItemIndicator />
      </span>
    </MenuRadioItem>
  );
  return (
    <Menu
      onOpenChange={(open) => {
        if (open) void load().then(setSources);
      }}
    >
      <ToolMenuTrigger label={gt`Choose display or window`}>
        <MonitorIcon />
      </ToolMenuTrigger>
      <MenuPopup align="end">
        {sources?.length ? (
          <MenuRadioGroup
            value={current?.id ?? ""}
            onValueChange={(id: string) => {
              const source = sources.find((entry) => entry.id === id);
              if (source) onSelect(source);
            }}
          >
            {displays.map(row)}
            {windows.length > 0 && (
              <MenuGroup>
                <MenuSeparator />
                <MenuGroupLabel>{gt`Windows`}</MenuGroupLabel>
                {windows.map(row)}
              </MenuGroup>
            )}
          </MenuRadioGroup>
        ) : (
          <MenuItem disabled>
            {sources ? gt`No displays or windows available` : gt`Loading…`}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}

function ToolMenuTrigger({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <MenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={label} />} />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

function ToolButton({
  label,
  pressed,
  onClick,
  children,
}: {
  readonly label: string;
  readonly pressed?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={label}
            aria-pressed={pressed}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}
