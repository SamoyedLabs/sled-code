import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { appleStreamEvent, createAppleStream } from "@t3tools/client-runtime/remote-desktop/apple";
import {
  desktopClipboardMessage,
  desktopFileMessage,
  desktopBlocked,
  desktopTakenOver,
} from "@t3tools/client-runtime/remote-desktop/copy";
import type { DesktopPreferences } from "@t3tools/client-runtime/remote-desktop/preferences";
import {
  RemoteDesktopSession,
  type DesktopSource,
} from "@t3tools/client-runtime/remote-desktop/session";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { DesktopStreamView } from "app-t3uikit";
import { msg } from "gt-i18n";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import {
  registerView,
  type SharedViewProps,
  Text,
  useRootContext,
  View,
  viewPropsSetters,
} from "nitro-ui-renderer";
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useMessages } from "../../i18n/messages.ts";
import { useAppForeground, useIsFocused } from "../../lib/screenState.ts";
import { useViewControllerSize } from "../../navigation/createSheetStackNavigator.tsx";
import type { RootRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { preferencesAtom, savePreferences } from "../../state/preferences.ts";
import { desktopCommands as commands, desktopOpened } from "../../state/remoteDesktop.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { ForcedAppearance } from "../../ui/theme.ts";
import {
  type DesktopPanelAction,
  type DesktopPanelHandle,
  DesktopStreamPanel,
} from "./DesktopStreamPanel.tsx";

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    DesktopStreamView: { view: DesktopStreamView; props: SharedViewProps };
  }
}
const Surface = registerView("DesktopStreamView", () => new DesktopStreamView(), viewPropsSetters);
const CONTROL_HEIGHT = 44;
/** Under this, either way up, a window is a phone's. SledDesktopSurface uses the same width. */
const PHONE_WIDTH = 600;

export function DesktopStreamScreen() {
  const { environmentId } = useRoute().params as RootRoutes["DesktopStream"];
  const navigation = useNavigation();
  const allowed = useAtomValue(commands.start.permissionAtom(environmentId));
  // The grant reads as missing while Sled reconnects, and a running session has to outlast that.
  const [granted, setGranted] = useState(allowed);
  if (allowed && !granted) setGranted(true);
  const focused = useIsFocused();
  const size = useViewControllerSize(useRootContext());
  const insets = useSafeArea("top", "left", "right");
  const m = useMessages();
  // A phone on its side has the empty room beside the camera; every other shape has it on top.
  const beside = size.width > size.height && Math.min(insets.left, insets.right) >= CONTROL_HEIGHT;
  const phone = Math.min(size.width, size.height) < PHONE_WIDTH;
  const chrome = {
    ...size,
    beside,
    phone,
    split: phone && size.height > size.width,
    top: beside ? 0 : Math.max(insets.top, CONTROL_HEIGHT),
    left: insets.left,
    right: insets.right,
  };
  const close = () => navigation.goBack();
  return (
    <ForcedAppearance.Provider value="dark">
      <View layout={{ flex: 1 }} style={{ background: "#000000" }}>
        {granted && focused && size.width > 0 ? (
          <SessionView
            key={environmentId}
            environmentId={environmentId}
            chrome={chrome}
            onClose={close}
          />
        ) : (
          <>
            <Controls chrome={chrome} onClose={close} />
            {granted ? null : (
              <Status chrome={chrome} text={m(msg("Remote Desktop access required"))} />
            )}
          </>
        )}
      </View>
    </ForcedAppearance.Provider>
  );
}

interface Chrome {
  readonly width: number;
  readonly height: number;
  readonly beside: boolean;
  readonly phone: boolean;
  /** Upright on a phone: a wide picture on top, with keys and a trackpad under it. */
  readonly split: boolean;
  readonly top: number;
  readonly left: number;
  readonly right: number;
}

function SessionView({
  environmentId,
  chrome,
  onClose,
}: {
  environmentId: EnvironmentId;
  chrome: Chrome;
  onClose: () => void;
}) {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const label = presentation?.entry.target.label ?? m(msg("Remote Desktop"));
  const { remoteDesktop: preferences } = useAtomValue(preferencesAtom);
  const trackpad = preferences.trackpad ?? chrome.phone;
  const save = (patch: Partial<DesktopPreferences>) =>
    void savePreferences({ remoteDesktop: { ...preferences, ...patch } });
  const [sources, setSources] = useState<DesktopSource[] | null>(null);
  const [panel, setPanel] = useState(false);
  const [transfer, setTransfer] = useState<string | null>(null);
  const [{ session, attach, connect }] = useState(() => {
    let surface: DesktopStreamView | null = null;
    const owner = new RemoteDesktopSession({
      transport: "rtp-v1",
      rpc: commands.bind(registry),
      createTransport: (emit, _mode, playAudio, useTrackpad) => {
        const view = surface;
        if (!view) return null;
        view.setOnState((value) => emit(appleStreamEvent(value)));
        const transport = createAppleStream(view, {
          audio: playAudio,
          trackpad: useTrackpad,
          hint: m(msg("Slide to move, tap to click, two fingers to scroll")),
          windows:
            registry.get(environmentPresentations.presentationAtom(environmentId))?.serverConfig
              ?.environment.platform.os === "windows",
        });
        return {
          ...transport,
          close: async () => {
            view.setOnState(undefined);
            const shown = owner.snapshot().phase === "connected";
            await transport.close();
            // The new picture is there to read by now.
            if (shown) desktopOpened(environmentId);
          },
        };
      },
    });
    const start = (trackpad: boolean) => {
      const { audio, quality, sources } = registry.get(preferencesAtom).remoteDesktop;
      void owner.connect({
        environmentId,
        label,
        audio,
        trackpad,
        quality,
        saved: sources[environmentId],
      });
    };
    return {
      session: owner,
      connect: start,
      attach: (view: DesktopStreamView | null) => {
        surface = view;
        void view?.streamRequest(JSON.stringify({ action: "computer", computer: environmentId }));
        if (view) start(trackpad);
        return () => {
          owner.stop();
          surface = null;
        };
      },
    };
  });
  const announce = (text: string | null) => {
    setTransfer(text);
    if (text) setTimeout(() => setTransfer((shown) => (shown === text ? null : shown)), 4000);
  };
  const moveFile = async (kind: "photos" | "file" | "receive") => {
    setTransfer(m(msg("Transferring file…")));
    const receiving = kind === "receive";
    const result = receiving
      ? await session.receiveFile(() => {})
      : await session.sendFile(() => {}, undefined, kind === "photos");
    const message =
      receiving && result === "done"
        ? null
        : desktopFileMessage(result, receiving ? "receive" : "send");
    announce(message && m(message));
  };
  const moveClipboard = async (direction: "send" | "receive") => {
    const done = await session.clipboard(direction);
    announce(m(desktopClipboardMessage(done, direction)));
  };
  const panelView = useRef<DesktopPanelHandle>(null);
  const closePanel = () => panelView.current?.leave(() => setPanel(false));
  const act = (action: DesktopPanelAction) => {
    closePanel();
    switch (action) {
      case "sendClipboard":
        return void moveClipboard("send");
      case "getClipboard":
        return void moveClipboard("receive");
      case "fit":
        return void session.resize(0, 0);
      default:
        return void moveFile(action);
    }
  };
  const openPanel = () => {
    session.hideKeyboard();
    setPanel(true);
    void session.sources(environmentId).then(setSources, () => setSources([]));
  };
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  // Its settings belong to a session, which another device can end.
  if (panel && state.phase === "idle") setPanel(false);
  const foreground = useAppForeground();
  useEffect(() => {
    if (foreground) session.resume();
    else session.pause();
  }, [foreground, session]);
  // Folding a phone open changes its default while the native session runs.
  useEffect(() => session.setTrackpad(trackpad), [session, trackpad]);
  const connected = state.phase === "connected";
  useEffect(() => {
    if (!panel || !connected) return;
    session.measure();
    const timer = setInterval(session.measure, 2000);
    return () => clearInterval(timer);
  }, [panel, connected, session]);
  const notice = state.phase === "recovering" ? m(msg("Reconnecting…")) : transfer;
  return (
    <>
      <View
        layout={{
          flex: 1,
          paddingTop: chrome.top,
          paddingLeft: chrome.left,
          paddingRight: chrome.right,
        }}
      >
        <Surface ref={attach} layout={{ flex: 1 }} />
      </View>
      {state.phase === "connecting" ? (
        <Status chrome={chrome} title={label} text={m(msg("Connecting…"))} busy />
      ) : state.phase === "idle" ? (
        <Status
          chrome={chrome}
          title={label}
          {...(state.error
            ? {
                text: m(
                  state.takenOver ? desktopTakenOver : state.blocked ? desktopBlocked : state.error,
                ),
              }
            : {})}
          action={{
            label: state.error && !state.takenOver ? m(msg("Try again")) : m(msg("Connect")),
            onPress: () => connect(trackpad),
          }}
        />
      ) : null}
      {notice ? <Notice text={notice} chrome={chrome} /> : null}
      <Controls
        chrome={chrome}
        onClose={onClose}
        {...(connected && state.keyboardAvailable && !chrome.split
          ? { onKeyboard: session.toggleKeyboard }
          : {})}
        {...(connected ? { onMore: openPanel } : {})}
      />
      {panel ? (
        <>
          <Pressable
            onPress={closePanel}
            layout={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
          />
          <DesktopStreamPanel
            ref={panelView}
            title={label}
            path={state.path}
            trip={state.trip}
            preferences={preferences}
            trackpad={trackpad}
            saved={preferences.sources[environmentId]}
            sources={sources}
            appWindow={state.appWindow === true}
            place={
              chrome.split
                ? {
                    kind: "drawer",
                    height: chrome.height - chrome.top - (chrome.width * 9) / 16 - 8,
                  }
                : {
                    kind: "popover",
                    top: chrome.beside ? 12 : chrome.top + 4,
                    right: chrome.beside ? chrome.right : Math.max(12, chrome.right),
                    width: chrome.width - 24,
                    height: chrome.height - (chrome.beside ? 24 : chrome.top + 24),
                  }
            }
            onClose={closePanel}
            onChange={(patch) => {
              save(patch);
              void session.change(patch);
            }}
            onTrackpad={(trackpad) => save({ trackpad })}
            onSource={(source) => {
              closePanel();
              save({
                sources: {
                  ...preferences.sources,
                  [environmentId]: { id: source.id, label: source.label },
                },
              });
              void session.change({ source });
            }}
            onAction={act}
          />
        </>
      ) : null}
    </>
  );
}

/** Three buttons in the room the screen's camera leaves empty, so they never cover the desktop. */
function Controls(props: {
  readonly chrome: Chrome;
  readonly onClose: () => void;
  readonly onKeyboard?: () => void;
  readonly onMore?: () => void;
}) {
  const { beside, top, left, right } = props.chrome;
  const line = beside
    ? ({ position: "absolute", top: 12, alignItems: "center" } as const)
    : ({
        position: "absolute",
        top: 0,
        height: top,
        flexDirection: "row",
        alignItems: "center",
      } as const);
  return (
    <>
      <View layout={{ ...line, ...(beside ? { left: 0, width: left } : { left: left + 13 }) }}>
        <ControlButton icon="xmark" onPress={props.onClose} />
      </View>
      <View layout={{ ...line, ...(beside ? { right: 0, width: right } : { right: right + 13 }) }}>
        {props.onMore && beside ? <ControlButton icon="ellipsis" onPress={props.onMore} /> : null}
        {props.onKeyboard ? <ControlButton icon="keyboard" onPress={props.onKeyboard} /> : null}
        {props.onMore && !beside ? <ControlButton icon="ellipsis" onPress={props.onMore} /> : null}
      </View>
    </>
  );
}

function ControlButton(props: { readonly icon: string; readonly onPress: () => void }) {
  return (
    <Pressable
      onPress={props.onPress}
      layout={{ width: 40, height: 44, alignItems: "center", justifyContent: "center" }}
    >
      <View
        layout={{ width: 34, height: 34, alignItems: "center", justifyContent: "center" }}
        style={{ background: "#ffffff2e", cornerRadius: 17 }}
      >
        <Icon name={props.icon} size={16} color="#ffffff" />
      </View>
    </Pressable>
  );
}

function Notice(props: { readonly text: string; readonly chrome: Chrome }) {
  return (
    <View
      layout={{
        position: "absolute",
        top: props.chrome.top + 10,
        left: props.chrome.left + 24,
        right: props.chrome.right + 24,
        alignItems: "center",
      }}
    >
      <View
        layout={{ paddingHorizontal: 14, paddingVertical: 8 }}
        style={{ background: "#1c1c1ee6", cornerRadius: 17 }}
      >
        <Text fontSize={14} color="#ffffff" textAlign="center" numberOfLines={0}>
          {props.text}
        </Text>
      </View>
    </View>
  );
}

function Status(props: {
  readonly chrome: Chrome;
  readonly title?: string;
  readonly text?: string;
  readonly busy?: boolean;
  readonly action?: { readonly label: string; readonly onPress: () => void };
}) {
  return (
    <View
      layout={{
        position: "absolute",
        left: 32,
        right: 32,
        ...(props.chrome.split
          ? { top: props.chrome.top, height: (props.chrome.width * 9) / 16 }
          : { top: 90, bottom: 60 }),
        gap: 12,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.title ? (
        <Text fontSize={20} fontWeight="semibold" color="#ffffff" textAlign="center">
          {props.title}
        </Text>
      ) : null}
      {props.text ? (
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {props.busy ? <ActivityIndicator layout={{ width: 20, height: 20 }} /> : null}
          <Text
            fontSize={15}
            color="#ffffffcc"
            textAlign="center"
            numberOfLines={0}
            layout={{ flexShrink: 1 }}
          >
            {props.text}
          </Text>
        </View>
      ) : null}
      {props.action ? (
        <View layout={{ marginTop: 8 }}>
          <Button label={props.action.label} tone="contrast" onPress={props.action.onPress} />
        </View>
      ) : null}
    </View>
  );
}
