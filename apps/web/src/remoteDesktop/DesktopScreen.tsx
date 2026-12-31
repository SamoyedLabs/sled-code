import { RegistryContext } from "@effect/atom-react";
import { createBrowserDesktopTransport } from "@t3tools/client-runtime/remote-desktop/browser";
import {
  desktopBlocked,
  desktopFileMessage,
  desktopRoute,
  desktopTakenOver,
} from "@t3tools/client-runtime/remote-desktop/copy";
import {
  RemoteDesktopSession,
  type DesktopSource,
} from "@t3tools/client-runtime/remote-desktop/session";
import { validDesktopText } from "@t3tools/client-runtime/remote-desktop/text";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { PortalContainerContext } from "~/components/ui/portal-container";
import { Spinner } from "~/components/ui/spinner";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";
import { remoteDesktopCommands } from "./commands";
import { DesktopToolbar } from "./DesktopToolbar";
import { saveDesktopPreview, useDesktopPreferences, useDesktopPreview } from "./preferences";

export interface DesktopView {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

type KeyboardLock = { readonly keyboard?: { readonly lock?: () => Promise<void> } };

/** One stream, connected for as long as it is on screen. */
export function DesktopScreen({
  view: { environmentId, label },
  popout = false,
  fill = popout,
  onClose,
}: {
  readonly view: DesktopView;
  /** Fills its own window, which also sets the size of a shared app window. */
  readonly popout?: boolean;
  /** Takes all the space it is given, with its toolbar as the page or window header. */
  readonly fill?: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const owner = useOwnerWindow();
  const [preferences, setPreferences] = useDesktopPreferences();
  const [preview] = useDesktopPreview(environmentId);
  const [playing, setPlaying] = useState<boolean | null>(null);
  const [typing, setTyping] = useState(false);
  // A full screen shows only what is inside it, so menus open here rather than in the page.
  const [popups, setPopups] = useState<HTMLElement | null>(null);
  const [{ session, elements, setVideo, setOverlay, setRoot, connect, mute }] = useState(() => {
    const elements: {
      video: HTMLVideoElement | null;
      overlay: HTMLCanvasElement | null;
      root: HTMLElement | null;
    } = { video: null, overlay: null, root: null };
    const { audio, quality, sources } = preferences;
    const session = new RemoteDesktopSession({
      transport: "rtp-v1",
      rpc: remoteDesktopCommands.bind(registry),
      createTransport: (emit, _mode, audio, _trackpad, quality) =>
        elements.video
          ? createBrowserDesktopTransport(elements.video, emit, {
              audio,
              quality,
              overlay: elements.overlay,
            })
          : null,
    });
    return {
      session,
      elements,
      connect: () =>
        void session.connect({
          environmentId,
          label,
          saved: sources[environmentId],
          quality,
          audio,
        }),
      setVideo: (element: HTMLVideoElement | null) => {
        elements.video = element;
      },
      setOverlay: (element: HTMLCanvasElement | null) => {
        elements.overlay = element;
      },
      setRoot: (element: HTMLElement | null) => {
        elements.root = element;
      },
      mute: (muted: boolean) => {
        if (elements.video) elements.video.muted = muted;
      },
    };
  });
  const { phase, error, takenOver, blocked, appWindow, path, trip } = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
  );
  const connected = phase === "connected";
  const [watchFullscreen] = useState(() => (notify: () => void) => {
    owner.document.addEventListener("fullscreenchange", notify);
    return () => owner.document.removeEventListener("fullscreenchange", notify);
  });
  const isFullscreen = useSyncExternalStore(
    watchFullscreen,
    () => owner.document.fullscreenElement !== null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The host lease and captured input live exactly as long as this screen, and end when either page unloads.
  useEffect(() => {
    const { video } = elements;
    const leave = () => {
      if (video && session.snapshot().phase === "connected")
        saveDesktopPreview(environmentId, video);
      session.stop();
    };
    connect();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [session, elements, connect, environmentId]);
  const fit = popout && connected && appWindow === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The native window's size drives the size of the app window on the computer.
  useEffect(() => {
    if (!fit) return;
    let timer = 0;
    const resize = () => {
      const { video } = elements;
      if (video) session.resize(video.clientWidth, video.clientHeight);
    };
    const settle = () => {
      owner.clearTimeout(timer);
      timer = owner.setTimeout(resize, 150);
    };
    resize();
    owner.addEventListener("resize", settle);
    return () => {
      owner.clearTimeout(timer);
      owner.removeEventListener("resize", settle);
    };
  }, [fit, owner, session, elements]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A new window's keyboard belongs to the computer as soon as it connects.
  useEffect(() => {
    if (popout && connected) elements.video?.focus();
  }, [popout, connected, elements]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The network's delay is only known by asking the connection.
  useEffect(() => {
    if (!connected) return;
    session.measure();
    const timer = owner.setInterval(session.measure, 3000);
    return () => owner.clearInterval(timer);
  }, [connected, owner, session]);

  const updatePlayback = (video: HTMLVideoElement) => {
    const hasAudio =
      video.srcObject instanceof MediaStream && video.srcObject.getAudioTracks().length > 0;
    setPlaying(hasAudio ? !video.muted : null);
  };
  const toggleSound = () => {
    setPreferences({ ...preferences, audio: playing !== true });
    if (playing === null) void session.change({ audio: true });
    else mute(playing);
  };
  const chooseSource = (source: DesktopSource) => {
    const { id, label } = source;
    setPreferences({
      ...preferences,
      sources: { ...preferences.sources, [environmentId]: { id, label } },
    });
    void session.change({ source });
  };
  const fullscreen = async () => {
    if (owner.document.fullscreenElement) {
      await owner.document.exitFullscreen();
      return;
    }
    try {
      await elements.root?.requestFullscreen();
      // Lets the computer receive Escape, Alt+Tab and other keys this device would keep.
      const { keyboard }: KeyboardLock = owner.navigator as Navigator & KeyboardLock;
      await keyboard?.lock?.();
    } catch {
      // Full screen still works without the extra keys.
    }
    elements.video?.focus();
  };
  const transfer = useDesktopTransfer(session);
  const message = error
    ? takenOver
      ? m(desktopTakenOver)
      : blocked
        ? m(desktopBlocked)
        : m(error)
    : null;
  return (
    <PortalContainerContext value={popups ?? undefined}>
      <div
        ref={setRoot}
        className={cn(
          "group/desktop relative flex min-h-0 flex-col [&:fullscreen]:h-full [&:fullscreen]:rounded-none [&:fullscreen]:border-0 [&:fullscreen]:bg-black",
          fill ? "h-full" : "overflow-hidden rounded-xl border bg-card",
        )}
      >
        <div
          className={cn(
            // In full screen it waits behind a small handle, clear of the computer's own menu bar.
            "group/bar shrink-0 group-[&:fullscreen]/desktop:absolute group-[&:fullscreen]/desktop:inset-x-0 group-[&:fullscreen]/desktop:top-0 group-[&:fullscreen]/desktop:z-10 group-[&:fullscreen]/desktop:mx-auto group-[&:fullscreen]/desktop:w-fit",
          )}
        >
          <div className="mx-auto hidden h-3 w-24 items-center justify-center group-[&:fullscreen]/desktop:flex">
            <div className="h-1 w-14 rounded-full bg-white/60 shadow-sm ring-1 ring-black/30" />
          </div>
          <DesktopToolbar
            className={cn(
              "group-[&:fullscreen]/desktop:absolute group-[&:fullscreen]/desktop:top-0 group-[&:fullscreen]/desktop:left-1/2 group-[&:fullscreen]/desktop:h-11 group-[&:fullscreen]/desktop:w-max group-[&:fullscreen]/desktop:max-w-[calc(100vw-2rem)] group-[&:fullscreen]/desktop:-translate-x-1/2 group-[&:fullscreen]/desktop:-translate-y-full group-[&:fullscreen]/desktop:gap-6 group-[&:fullscreen]/desktop:rounded-b-xl group-[&:fullscreen]/desktop:border group-[&:fullscreen]/desktop:bg-popover group-[&:fullscreen]/desktop:px-3 group-[&:fullscreen]/desktop:shadow-lg group-[&:fullscreen]/desktop:transition-transform group-[&:fullscreen]/desktop:delay-150 group-has-[:focus-visible]/bar:translate-y-0! group-hover/bar:translate-y-0! group-has-data-popup-open/bar:translate-y-0! motion-reduce:transition-none",
              fill
                ? cn(
                    "drag-region h-[var(--workspace-topbar-height)] px-3 wco:pr-(--workspace-native-controls-inset)",
                    COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
                  )
                : "min-h-11 flex-wrap px-3 py-1.5",
            )}
            title={label}
            status={transfer.status ?? (phase === "recovering" ? gt`Reconnecting…` : null)}
            route={connected && path ? m(desktopRoute(path, trip)) : null}
            tone={connected ? (path === "relayed" ? "relayed" : "good") : "waiting"}
            connected={connected}
            busy={transfer.busy}
            clipboard={owner.isSecureContext}
            sound={playing === true}
            typing={typing}
            quality={preferences.quality}
            selected={preferences.sources[environmentId]}
            loadSources={() => session.sources(environmentId).catch(() => [])}
            onSource={chooseSource}
            onQuality={(quality) => {
              setPreferences({ ...preferences, quality });
              void session.change({ quality });
            }}
            onSound={toggleSound}
            onTyping={() => setTyping(!typing)}
            onClipboard={transfer.clipboard}
            onSend={() => {
              const picker = document.createElement("input");
              picker.type = "file";
              picker.multiple = true;
              picker.addEventListener("change", () => transfer.send([...(picker.files ?? [])]));
              picker.click();
            }}
            onReceive={transfer.receive}
            onPictureInPicture={
              !popout && document.pictureInPictureEnabled
                ? () => {
                    void elements.video?.requestPictureInPicture().catch(() => undefined);
                  }
                : undefined
            }
            isFullscreen={isFullscreen}
            onFullscreen={document.fullscreenEnabled ? () => void fullscreen() : undefined}
            onClose={popout && window.desktopBridge ? undefined : onClose}
          />
        </div>
        {connected && typing && (
          <div className="px-3 pb-2 group-[&:fullscreen]/desktop:order-last group-[&:fullscreen]/desktop:pt-2">
            <DesktopText session={session} />
          </div>
        )}
        <div
          className={cn(
            "relative min-h-0 overflow-hidden bg-black group-[&:fullscreen]/desktop:max-h-none group-[&:fullscreen]/desktop:flex-1",
            fill ? "flex-1" : "aspect-video max-h-[70vh] w-full",
          )}
          onDragOver={(event) => {
            if (!connected || !event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = transfer.busy ? "none" : "copy";
          }}
          onDrop={(event) => {
            if (!connected || !event.dataTransfer.files.length) return;
            event.preventDefault();
            transfer.send([...event.dataTransfer.files]);
          }}
        >
          <video
            ref={setVideo}
            aria-label={gt`Host computer viewer`}
            muted
            onPlaying={(event) => updatePlayback(event.currentTarget)}
            onVolumeChange={(event) => updatePlayback(event.currentTarget)}
            playsInline
            tabIndex={connected ? 0 : -1}
            className={cn(
              "absolute inset-0 size-full touch-none object-contain outline-none",
              !popout &&
                "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            )}
          />
          <canvas
            ref={setOverlay}
            aria-hidden
            className="pointer-events-none absolute inset-0 size-full object-contain"
          />
          <div
            className={cn(
              "absolute inset-0 flex items-center justify-center bg-black transition-[opacity,visibility] duration-300 motion-reduce:transition-none",
              (phase === "connected" || phase === "recovering") && "invisible opacity-0",
            )}
          >
            {preview && (
              <img
                src={preview.picture}
                alt=""
                className="absolute inset-0 size-full scale-105 object-cover opacity-45 blur-xl"
              />
            )}
            <div className="relative flex max-w-md flex-col items-center gap-2 px-6 text-center text-white">
              <div className="text-xl font-semibold text-balance">{label}</div>
              {message ? (
                <>
                  <p role="alert" className="text-sm text-balance text-white/75">
                    {message}
                  </p>
                  <div className="mt-3">
                    <Button onClick={connect}>
                      {takenOver ? gt`Use here instead` : gt`Try again`}
                    </Button>
                  </div>
                </>
              ) : (
                <p role="status" className="flex items-center gap-2 text-sm text-white/75">
                  <Spinner />
                  {gt`Connecting…`}
                </p>
              )}
            </div>
          </div>
        </div>
        <div ref={setPopups} />
      </div>
    </PortalContainerContext>
  );
}

type TransferState =
  | { readonly kind: "copying" | "copied" | "copyFailed" }
  | { readonly kind: "sending"; readonly name: string; readonly percent: number }
  | { readonly kind: "receiving"; readonly percent: number }
  | { readonly kind: "ended"; readonly message: string | null };

function useDesktopTransfer(session: RemoteDesktopSession) {
  const gt = useGT();
  const m = useMessages();
  const [state, setState] = useState<TransferState | null>(null);
  const finish = (result: TransferState) => {
    setState(result);
    setTimeout(() => setState((current) => (current === result ? null : current)), 6000);
  };
  const percent = (fraction: number) => Math.round(fraction * 100);
  const status = () => {
    switch (state?.kind) {
      case undefined:
      case "copying":
        return null;
      case "copied":
        return gt`Copied`;
      case "copyFailed":
        return gt`Could not transfer clipboard text`;
      case "sending":
        return gt`Sending ${{ name: state.name }} · ${{ percent: state.percent }}%`;
      case "receiving":
        return gt`Receiving file · ${{ percent: state.percent }}%`;
      case "ended":
        return state.message && m(state.message);
    }
  };
  return {
    busy: state?.kind === "copying" || state?.kind === "sending" || state?.kind === "receiving",
    status: status(),
    clipboard: async (direction: "send" | "receive") => {
      setState({ kind: "copying" });
      finish({ kind: (await session.clipboard(direction)) ? "copied" : "copyFailed" });
    },
    send: async (files: readonly File[]) => {
      for (const file of files) {
        const report = (fraction: number) =>
          setState({ kind: "sending", name: file.name, percent: percent(fraction) });
        report(0);
        const result = await session.sendFile(report, file);
        finish({ kind: "ended", message: desktopFileMessage(result, "send") });
        if (result !== "done") return;
      }
    },
    receive: async () => {
      const report = (fraction: number) =>
        setState({ kind: "receiving", percent: percent(fraction) });
      report(0);
      const result = await session.receiveFile(report);
      finish({ kind: "ended", message: desktopFileMessage(result, "receive") });
    },
  };
}

function DesktopText({ session }: { session: RemoteDesktopSession }) {
  const gt = useGT();
  const [text, setText] = useState("");
  const label = gt`Type on the remote computer`;
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (session.sendText(text)) setText("");
      }}
    >
      <Input
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(event) => setText(event.target.value)}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        aria-invalid={text.length > 0 && !validDesktopText(text)}
      />
      <Button variant="outline" type="submit" disabled={!validDesktopText(text)}>{gt`Send`}</Button>
    </form>
  );
}
