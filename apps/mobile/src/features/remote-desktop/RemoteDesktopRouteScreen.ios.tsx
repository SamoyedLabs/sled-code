import { useGT, useMessages } from "gt-react-native";
import {
  RemoteDesktopView,
  appleStreamAvailable,
  getRemoteDesktopPreview,
  remoteDesktopAcceptanceEnabled,
  type RemoteDesktopHandle,
} from "@t3tools/mobile-remote-desktop-native";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  useCallback,
  useContext,
  useMemo,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useFocusEffect, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { AppState, View } from "react-native";
import type { RemoteDesktopStatus } from "@t3tools/contracts/remoteDesktop";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { IconButton } from "../../components/ui/IconButton";
import { AppText } from "../../components/ui/AppText";
import { RegistryContext } from "@effect/atom-react";
import { useConnectionController } from "../connection/useConnectionController";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { remoteDesktopCommands } from "./remoteDesktopCommands";
import { RemoteDesktopSession } from "@t3tools/client-runtime/remote-desktop/session";
import { appleTransport, createAppleStream } from "@t3tools/client-runtime/remote-desktop/apple";
import {
  desktopBlocked,
  desktopFileMessage,
  desktopTakenOver,
} from "@t3tools/client-runtime/remote-desktop/copy";
import { Menu } from "../../components/ui/Menu";
import { useRemoteDesktopPreferences } from "./remoteDesktopPreferences";
import { createNativeTransport } from "./nativeTransport";
import {
  RemoteDesktopComputerPicker,
  type RemoteDesktopPickerComputer,
} from "./RemoteDesktopComputerPicker";
import { useSafeAreaInsets } from "react-native-safe-area-context";

function value<A, E>(result: AtomCommandResult<A, E>): A {
  if (AsyncResult.isSuccess(result)) return result.value;
  if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
  throw new Error("Remote desktop request did not complete");
}

const idleSnapshot: ReturnType<RemoteDesktopSession["snapshot"]> = {
  phase: "idle",
  environmentId: null,
  host: "",
  path: null,
  error: null,
};
const snapshotIdle = () => idleSnapshot;
const subscribeIdle = () => () => {};

type ReadinessState =
  | "ready"
  | "unavailable"
  | "permissions"
  | "disabled"
  | "unauthorized"
  | "error";

interface ComputerCheck {
  readonly state: ReadinessState;
  readonly fingerprint?: string | undefined;
  readonly preview?: string | undefined;
}

async function probeComputerReadiness(
  id: EnvironmentId,
  fetchStatus: (id: EnvironmentId) => Promise<RemoteDesktopStatus>,
): Promise<{ readonly check: ComputerCheck; readonly cacheable: boolean }> {
  try {
    const status = await fetchStatus(id);
    const nextState = readiness(status);
    return {
      check: {
        state: nextState,
        fingerprint: nextState === "ready" ? (status.hostFingerprint ?? undefined) : undefined,
      },
      cacheable: true,
    };
  } catch (error) {
    return {
      check: {
        state:
          typeof error === "object" &&
          error !== null &&
          "_tag" in error &&
          error._tag === "EnvironmentAuthorizationError"
            ? "unauthorized"
            : "error",
      },
      cacheable: false,
    };
  }
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function RemoteDesktopRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId } | undefined>) {
  const gt = useGT();
  const m = useMessages();
  useFocusEffect(
    useCallback(() => {
      const activation = activateKeepAwakeAsync("t3-remote-desktop");
      void activation.catch(() => {});
      return () => {
        void activation.then(() => deactivateKeepAwake("t3-remote-desktop")).catch(() => {});
      };
    }, []),
  );
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const native = useRef<RemoteDesktopHandle | null>(null);
  const pickerGeneration = useRef(0);
  const connections = useConnectionController();
  const { colorScheme } = useControlTheme();
  const connectionsRef = useRef(connections);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the route-owned imperative session callbacks synchronized with the connection registry.
  useEffect(() => {
    connectionsRef.current = connections;
  }, [connections]);
  const registry = useContext(RegistryContext);
  const rpc = useMemo(() => remoteDesktopCommands.bind(registry), [registry]);
  const [preferStream, setPreferStream] = useState(!remoteDesktopAcceptanceEnabled);
  const [choose, setChoose] = useState(false);
  const [preferences, savePreferences] = useRemoteDesktopPreferences();
  const { audio, trackpad = false, quality, sources: savedSources } = preferences;
  const [sources, setSources] = useState<{ id: string; label: string; onPress: () => void }[]>();
  const [transfer, setTransfer] = useState<string | null>(null);
  const hint = gt`Slide to move, tap to click, two fingers to scroll`;
  const [session, setSession] = useState<RemoteDesktopSession | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the native session and app-background subscription for this mounted route.
  useEffect(() => {
    const owner = new RemoteDesktopSession({
      signalingReady: (environmentId) =>
        connectionsRef.current.connectedEnvironments.some(
          (entry) =>
            entry.environmentId === environmentId &&
            entry.isEnabled &&
            entry.connectionState === "connected",
        ),
      ...(remoteDesktopAcceptanceEnabled
        ? {
            trace: (environmentId, event) => {
              const connection = connectionsRef.current.connectedEnvironments.find(
                (entry) => entry.environmentId === environmentId,
              );
              void native.current
                ?.recordAcceptanceEvent(
                  JSON.stringify({
                    ...event,
                    connectionState: connection?.connectionState ?? "missing",
                  }),
                )
                .catch(() => {});
            },
          }
        : {}),
      transport: (status) =>
        appleStreamAvailable ? appleTransport(status, preferStream) : undefined,
      createTransport: (_, mode, playAudio, useTrackpad) => {
        const view = native.current;
        if (mode === "rtp-v1" && view)
          return {
            ...createAppleStream(view, {
              hint,
              windows: false,
              audio: playAudio,
              trackpad: useTrackpad,
            }),
            close: () => view.closeNativeSession(),
          };
        return createNativeTransport(view);
      },
      rpc,
    });
    setSession(owner);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") {
        pickerGeneration.current++;
        owner.pause();
      } else if (state === "active") owner.resume();
    });
    return () => {
      subscription.remove();
      owner.stop();
    };
  }, [rpc, preferStream, hint]);
  const state = useSyncExternalStore(
    session?.subscribe ?? subscribeIdle,
    session?.snapshot ?? snapshotIdle,
  );
  const requested = route.params?.environmentId;
  const openedRequest = useRef<EnvironmentId | null>(null);
  const [pickerOpen, setPickerOpen] = useState(!requested);
  const closePicker = useCallback(() => {
    pickerGeneration.current++;
    setSources(undefined);
    setPickerOpen(false);
  }, []);
  const [refreshing, setRefreshing] = useState<EnvironmentId | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [checks, setChecks] = useState<ReadonlyMap<EnvironmentId, ComputerCheck>>(new Map());
  const cache = useRef(new Map<EnvironmentId, ComputerCheck & { checkedAt: number }>());
  const current = state.environmentId ?? undefined;
  const savedIds = new Set(connections.connectedEnvironments.map((entry) => entry.environmentId));
  const labels = connections.connectedEnvironments.map((entry) => entry.environmentLabel);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Probe capabilities only while opening the picker, with bounded concurrent RPCs.
  useEffect(() => {
    if (!pickerOpen) return;
    let cancelled = false;
    const previewRefresh = native.current?.refreshPickerPreview?.().catch(() => undefined);
    const eligible = connectionsRef.current.connectedEnvironments.filter(
      (entry) => entry.isEnabled && entry.connectionState === "connected",
    );
    const readNext = async () => {
      for (let entry = eligible.shift(); entry; entry = eligible.shift()) {
        if (cancelled) return;
        const id = entry.environmentId;
        const previous = cache.current.get(id);
        let check: ComputerCheck;
        if (previous && Date.now() - previous.checkedAt < 10_000) {
          check = previous;
        } else {
          const probed = await probeComputerReadiness(id, rpc.status);
          check = probed.check;
          if (!cancelled && probed.cacheable) {
            cache.current.set(id, { ...check, checkedAt: Date.now() });
          }
        }
        if (cancelled) return;
        setChecks((old) => {
          const last = old.get(id);
          return new Map(old).set(id, {
            ...check,
            preview: last?.fingerprint === check.fingerprint ? last?.preview : undefined,
          });
        });
        if (check.fingerprint) {
          await previewRefresh;
          const preview = await getRemoteDesktopPreview(check.fingerprint).catch(() => null);
          if (!cancelled && preview)
            setChecks((old) => new Map(old).set(id, { ...check, preview }));
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(eligible.length, 4) }, readNext));
    return () => {
      cancelled = true;
    };
  }, [pickerOpen, rpc]);

  const chooseHost = useCallback(() => {
    const connections = connectionsRef.current;
    pickerGeneration.current++;
    setPickerError(null);
    setPickerOpen(true);
    if (!connections.relayDiscovery.isRefreshing) void connections.refreshRelayEnvironments();
  }, []);
  useFocusEffect(
    useCallback(() => {
      const opening =
        openedRequest.current !== requested &&
        connectionsRef.current.connectedEnvironments.some(
          (entry) =>
            entry.environmentId === requested &&
            entry.isEnabled &&
            entry.connectionState === "connected",
        );
      if (!opening) chooseHost();
      return closePicker;
    }, [chooseHost, closePicker, requested]),
  );

  const requestedEntry = connections.connectedEnvironments.find(
    (entry) =>
      entry.environmentId === requested && entry.isEnabled && entry.connectionState === "connected",
  );
  const requestedLabel = requestedEntry?.environmentLabel;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A bot's computer opens once, as soon as this route owns a session for it.
  useEffect(() => {
    if (!session || !requested || requestedLabel === undefined) return;
    if (openedRequest.current === requested) return;
    openedRequest.current = requested;
    closePicker();
    void session.connect({
      environmentId: requested,
      label: requestedLabel,
      audio: preferStream && audio,
      trackpad,
      ...(preferStream ? { quality } : {}),
    });
  }, [session, requested, requestedLabel, closePicker, preferStream, audio, trackpad, quality]);

  const moveFile = async (kind: "photos" | "file" | "receive") => {
    if (!session) return;
    setTransfer(gt`Transferring file…`);
    const receiving = kind === "receive";
    const result = receiving
      ? await session.receiveFile(() => {})
      : await session.sendFile(() => {}, undefined, kind === "photos");
    const message =
      receiving && result === "done"
        ? null
        : desktopFileMessage(result, receiving ? "receive" : "send");
    const text = message && m(message);
    setTransfer(text);
    if (text) setTimeout(() => setTransfer((shown) => (shown === text ? null : shown)), 5000);
  };

  const readinessLabel = (readinessState: ReadinessState | undefined): string => {
    switch (readinessState) {
      case "ready":
        return gt`Ready`;
      case "unavailable":
        return gt`Remote Desktop unavailable`;
      case "permissions":
        return gt`Screen recording or accessibility permission required`;
      case "disabled":
        return gt`Enable Remote Desktop on this computer`;
      case "unauthorized":
        return gt`Remote Desktop access required`;
      case "error":
        return gt`Could not check Remote Desktop`;
      case undefined:
        return gt`Remote Desktop status unchecked`;
    }
  };

  const computers: RemoteDesktopPickerComputer[] = connections.connectedEnvironments.map(
    (entry) => {
      const id = entry.environmentId;
      const saved = preferStream && appleStreamAvailable ? savedSources[id] : undefined;
      const nameOf = (source: { readonly id: string; readonly label: string }) =>
        source.id === "virtual" ? gt`Virtual display` : source.label;
      const address = connectionAddress(entry.displayUrl);
      const details: string[] = [];
      if (address && labels.filter((existing) => existing === entry.environmentLabel).length > 1)
        details.push(address);
      if (saved) details.push(nameOf(saved));
      const connect = async () => {
        const target = {
          environmentId: id,
          label: entry.environmentLabel,
          audio: preferStream && audio,
          trackpad,
          saved,
          ...(preferStream ? { quality } : {}),
        };
        if (choose && preferStream && appleStreamAvailable && session && state.phase === "idle") {
          const generation = ++pickerGeneration.current;
          setPickerError(null);
          setRefreshing(id);
          const list = await session.sources(id).catch(() => []);
          setRefreshing(null);
          if (generation !== pickerGeneration.current) return;
          if (!list.length) {
            setPickerError(gt`No displays or windows available`);
            return;
          }
          setSources(
            list.map((source) => ({
              id: source.id,
              label: nameOf(source),
              onPress: () => {
                if (generation !== pickerGeneration.current) return;
                closePicker();
                savePreferences({
                  sources: { ...savedSources, [id]: { id: source.id, label: source.label } },
                });
                void session.connect({ ...target, source });
              },
            })),
          );
          return;
        }
        closePicker();
        void session?.connect(target);
      };
      const selected = current === id;
      const connection = entry.connectionState;
      const check = checks.get(id);
      const checkState = check?.state;
      const isConnecting = connection === "connecting" || connection === "reconnecting";
      const label = !entry.isEnabled
        ? gt`Disabled on this device`
        : connection === "connected"
          ? readinessLabel(checkState)
          : isConnecting
            ? gt`Connecting to Sled`
            : gt`Offline`;
      const action =
        refreshing === id
          ? undefined
          : selected
            ? "select"
            : !entry.isEnabled
              ? "enable"
              : connection !== "connected"
                ? isConnecting
                  ? undefined
                  : "reconnect"
                : checkState === "unauthorized" && entry.isRelayManaged
                  ? "refreshAccess"
                  : checkState === "ready" || checkState === undefined || checkState === "error"
                    ? "connect"
                    : undefined;
      return {
        id,
        name: entry.environmentLabel,
        preview: checkState === "ready" ? check?.preview : undefined,
        detail: details.join(" · ") || undefined,
        section:
          !selected &&
          (!entry.isEnabled ||
            checkState === "unauthorized" ||
            checkState === "disabled" ||
            checkState === "permissions")
            ? "setup"
            : entry.isRelayManaged
              ? "sled"
              : "saved",
        status:
          refreshing === id
            ? gt`Refreshing Sled Connect access…`
            : selected
              ? gt`Current computer / ${{ status: state.phase === "connected" ? gt`Connected` : label }}`
              : label,
        action,
        selected,
        busy: refreshing === id || (entry.isEnabled && isConnecting),
        onPress: async () => {
          if (!entry.isEnabled) {
            void connections.setEnvironmentEnabled(id, true);
            return;
          }
          if (connection !== "connected") {
            void connections.retryEnvironment(id);
            return;
          }
          if (checkState === "unauthorized" && entry.isRelayManaged) {
            const generation = pickerGeneration.current;
            setRefreshing(id);
            setPickerError(null);
            const fallbackError = gt`Couldn't refresh Sled Connect access.`;
            let refreshed = false;
            try {
              value(await connections.refreshRelayAccess(id));
              refreshed = true;
            } catch (error) {
              if (generation === pickerGeneration.current) {
                setPickerError(errorMessage(error, fallbackError));
              }
            }
            setRefreshing(null);
            if (refreshed && generation === pickerGeneration.current) {
              cache.current.delete(id);
              void connect();
            }
            return;
          }
          if (selected) closePicker();
          else void connect();
        },
      };
    },
  );
  for (const { environment, availability, status } of connections.relayEnvironments) {
    if (savedIds.has(environment.environmentId) || availability === "offline") continue;
    computers.push({
      id: environment.environmentId,
      name: environment.label,
      section: "sled",
      machine: status?.descriptor?.platform.machine,
      status:
        availability === "online"
          ? gt`Available on Sled Connect`
          : availability === "checking"
            ? gt`Checking Sled Connect`
            : gt`Could not check connection`,
      action: availability === "online" ? "enable" : undefined,
      busy: availability === "checking",
      onPress: () => {
        void connections.connectRelayEnvironment(environment);
      },
    });
  }

  const error = state.takenOver
    ? m(desktopTakenOver)
    : state.blocked
      ? m(desktopBlocked)
      : state.error && m(state.error);
  const inlinePicker = pickerOpen && state.phase === "idle";
  const pathSuffix = state.path ? ` · ${state.path === "direct" ? gt`Direct` : gt`Relayed`}` : "";
  const headerStatus =
    state.phase === "idle"
      ? gt`Your computers`
      : state.phase === "connected"
        ? gt`Connected to ${{ host: state.host }}${{ path: pathSuffix }}`
        : state.phase === "recovering"
          ? gt`Reconnecting to ${{ host: state.host }}${{ path: pathSuffix }}`
          : gt`Connecting to ${{ host: state.host }}${{ path: pathSuffix }}`;
  return (
    <View className="flex-1 bg-screen">
      <View
        className="flex-1"
        accessibilityElementsHidden={inlinePicker}
        pointerEvents={inlinePicker ? "none" : "auto"}
        style={{
          paddingTop: insets.top,
          // Sled Stream keeps its picture clear of the home indicator itself.
          paddingBottom: preferStream && appleStreamAvailable ? 0 : insets.bottom,
          opacity: inlinePicker ? 0 : 1,
        }}
      >
        <View className="gap-2 border-b border-border px-4 py-3">
          <View className="flex-row items-center justify-between gap-3">
            <IconButton
              minimumTargetSize={44}
              icon="chevron.left"
              accessibilityLabel={gt`Back`}
              onPress={() => {
                session?.stop();
                chooseHost();
              }}
            />
            <AppText className="min-w-0 flex-1" textRole="footnote" numberOfLines={2}>
              {headerStatus}
            </AppText>
            {state.phase === "connected" && state.keyboardAvailable && session ? (
              <IconButton
                minimumTargetSize={44}
                icon="keyboard"
                accessibilityLabel={gt`Keyboard`}
                onPress={session.toggleKeyboard}
              />
            ) : null}
            {state.phase === "connected" && session?.canMoveFiles ? (
              <Menu
                actions={[
                  ...(state.appWindow
                    ? [
                        {
                          id: "fit",
                          title: gt`Fit window to this screen`,
                          image: "rectangle.expand.diagonal",
                        },
                      ]
                    : []),
                  { id: "photos", title: gt`Send photo or video`, image: "photo" },
                  { id: "file", title: gt`Send file`, image: "arrow.up.doc" },
                  { id: "receive", title: gt`Get copied file`, image: "arrow.down.doc" },
                ]}
                onPressAction={({ nativeEvent }) => {
                  switch (nativeEvent.event) {
                    case "fit":
                      session.resize(0, 0);
                      return;
                    case "photos":
                    case "file":
                    case "receive":
                      void moveFile(nativeEvent.event);
                  }
                }}
              >
                <IconButton
                  minimumTargetSize={44}
                  icon="ellipsis"
                  accessibilityLabel={gt`More actions`}
                />
              </Menu>
            ) : null}
            <IconButton
              minimumTargetSize={44}
              icon="desktopcomputer"
              accessibilityLabel={
                state.phase === "idle" ? gt`Connect to computer` : gt`Switch computer`
              }
              disabled={session === null}
              onPress={chooseHost}
            />
          </View>
          {error ? (
            <AppText
              textRole="footnote"
              accessibilityRole="alert"
              className="text-foreground-muted"
            >
              {error}
            </AppText>
          ) : transfer && state.phase === "connected" ? (
            <AppText
              textRole="footnote"
              accessibilityLiveRegion="polite"
              className="text-foreground-muted"
            >
              {transfer}
            </AppText>
          ) : null}
        </View>
        <RemoteDesktopView
          ref={native}
          appearance={colorScheme}
          style={{ flex: 1 }}
          pointerEvents={
            state.phase === "connecting" || state.phase === "recovering" ? "none" : "auto"
          }
          onNativeState={(event) => session?.transportState(event.nativeEvent)}
        />
      </View>
      <RemoteDesktopComputerPicker
        sources={sources}
        cancelSources={() => setSources(undefined)}
        visible={pickerOpen}
        inline={state.phase === "idle"}
        stream={
          appleStreamAvailable
            ? {
                enabled: preferStream,
                set: setPreferStream,
                audio,
                setAudio: (audio) => savePreferences({ audio }),
                choose,
                setChoose,
                trackpad,
                setTrackpad: (trackpad) => savePreferences({ trackpad }),
                quality,
                setQuality: (quality) => savePreferences({ quality }),
              }
            : undefined
        }
        title={current ? gt`Switch computer` : gt`Computers`}
        computers={computers}
        emptyMessage={
          connections.relayDiscovery.isRefreshing
            ? gt`Finding computers on Sled Connect...`
            : gt`Use Add computer to find computers on Sled Connect or add one manually.`
        }
        discoveryError={connections.relayDiscovery.error}
        selectionError={pickerError}
        onClose={() => {
          if (state.phase !== "idle") {
            closePicker();
            return;
          }
          if (navigation.canGoBack()) navigation.goBack();
          else navigation.navigate("Home");
        }}
        onAddComputer={() => {
          if (!inlinePicker) closePicker();
          navigation.navigate("SettingsEnvironmentNew");
        }}
        onDisconnect={
          current
            ? () => {
                closePicker();
                session?.stop();
              }
            : undefined
        }
      />
    </View>
  );
}

function readiness(status: RemoteDesktopStatus): ReadinessState {
  if (!status.available) return "unavailable";
  if (
    status.permissions &&
    (!status.permissions.screenRecording || !status.permissions.accessibility)
  ) {
    return "permissions";
  }
  if (
    !status.enabled ||
    !status.remoteEnabled ||
    !status.internetEnabled ||
    !(status.hostFingerprint || (appleStreamAvailable && status.rtpFingerprint))
  ) {
    return "disabled";
  }
  return "ready";
}

function connectionAddress(address: string) {
  try {
    return new URL(address).host || undefined;
  } catch {
    return undefined;
  }
}
