import { BotDetail } from "./BotDetail";
import { useBotReducedMotion } from "./botFeedback";
import { OpenBotTypography } from "./upstream/OpenBotTypography";
import {
  BOT_SETTINGS_PAGES,
  BotComputerSettings,
  BotComputerSettingsPage,
  type BotSettingsPage,
} from "../settings/BotComputerSettings";
import { DataEnvironment } from "../settings/DataEnvironment";
import { BotRoutineTools } from "./BotRoutineTools";
import { botHostNotice } from "@t3tools/client-runtime/openbot/presentation";
import { BotProviderChoice } from "../settings/BotProviderChoice";
import { ComputerEnvironment } from "../settings/ComputerEnvironment";
import { BotWorkflows } from "../settings/BotWorkflows";
import { BotChannels } from "../settings/BotChannels";
import { BotProviderSetup } from "../settings/BotProviderSetup";
import { BotAttention } from "../settings/BotAttention";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useLayoutEffect, useRef, useState } from "react";
import { Keyboard, Platform, View, useWindowDimensions } from "react-native";
import Animated, {
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { requireOptionalNativeModule } from "expo";
import { isCommittedRightSwipe } from "./bots-edge-gesture";
import { useReturnToCode } from "./useReturnToCode";
import { scheduleOnRN } from "react-native-worklets";
import { BotNativeWorkspace, type BotSelection } from "./BotNativeWorkspace";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  providerModels,
  providerStatus,
  validProviderChoice,
  botCreateRequest,
  EMPTY_BOT_PROVIDER_CHOICE,
  type BotProviderChoice as ProviderChoice,
} from "@t3tools/client-runtime/openbot/presentation";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { openbot } from "../../state/openbot";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { useSettingsEnvironmentMenu } from "../settings/components/SettingsEnvironmentFilterHeader";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../settings/settings-environment-filter";
import { T, useGT, useMessages } from "gt-react-native";
import { useHeldValue } from "./useHeldValue";

export function SettingsBotsRouteScreen({
  route,
}: StaticScreenProps<{ environmentId: EnvironmentId; page?: BotSettingsPage } | undefined>) {
  return (
    <OpenBotTypography>
      <BotSettingsScreen environmentId={route.params?.environmentId} page={route.params?.page} />
    </OpenBotTypography>
  );
}

function LeftBotsPage({
  openRoster,
  openingVelocity,
  quickAction,
  showHiddenChats,
  initialSelection,
}: {
  openRoster: boolean;
  openingVelocity: number;
  quickAction?: "search";
  showHiddenChats?: boolean;
  initialSelection?: BotSelection | undefined;
}) {
  const { width } = useWindowDimensions();
  const focused = useIsFocused();
  const returnToCode = useReturnToCode();
  const reduceMotion = useBotReducedMotion();
  const position = useSharedValue(reduceMotion ? 0 : -1);
  const started = useRef(false);
  const leaving = useRef(false);
  const closing = useSharedValue(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [directChatOpen, setDirectChatOpen] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Hide the native Expo Tools overlay while it would cover the Bots menu.
  useLayoutEffect(() => {
    if (!__DEV__) return;
    const devMenu = requireOptionalNativeModule<{ setToolsButtonVisible(visible: boolean): void }>(
      "ExpoDevMenu",
    );
    devMenu?.setToolsButtonVisible(false);
    return () => devMenu?.setToolsButtonVisible(true);
  }, []);
  const dragStart = useSharedValue(0);
  const close = (velocity = 0) => {
    if (leaving.current) return;
    leaving.current = true;
    closing.set(true);
    Keyboard.dismiss();
    if (reduceMotion) {
      returnToCode();
      return;
    }
    position.set(
      withSpring(
        -1,
        {
          duration: 300,
          dampingRatio: 1,
          overshootClamping: true,
          velocity: Math.max(-3, Math.min(0, velocity / width)),
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          if (finished) scheduleOnRN(returnToCode);
        },
      ),
    );
  };
  const gesture = usePanGesture({
    enabled: focused && !drawerOpen && !directChatOpen,
    activeOffsetX: -16,
    failOffsetX: 8,
    failOffsetY: [-20, 20],
    maxPointers: 1,
    onActivate: () => {
      "worklet";
      if (closing.get()) return;
      cancelAnimation(position);
      dragStart.set(position.get());
    },
    onUpdate: (event) => {
      "worklet";
      if (!reduceMotion && !closing.get())
        position.set(Math.min(0, Math.max(-1, dragStart.get() + event.translationX / width)));
    },
    onDeactivate: (event) => {
      "worklet";
      if (closing.get()) return;
      if (
        !event.canceled &&
        isCommittedRightSwipe(-event.translationX, event.translationY, -event.velocityX)
      ) {
        scheduleOnRN(close, event.velocityX);
      } else {
        position.set(
          withSpring(0, {
            duration: 300,
            dampingRatio: 1,
            overshootClamping: true,
            reduceMotion: ReduceMotion.System,
          }),
        );
      }
    },
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: width * position.get() }] }));
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessibilityViewIsModal
        onLayout={() => {
          if (started.current) return;
          started.current = true;
          // Start after the native modal has laid out. Fabric can mount its stack
          // while the presentation is still offscreen.
          requestAnimationFrame(() => {
            if (leaving.current) return;
            position.set(
              withSpring(0, {
                duration: 300,
                dampingRatio: 1,
                overshootClamping: true,
                velocity: Math.max(0, Math.min(3, openingVelocity / width)),
                reduceMotion: ReduceMotion.System,
              }),
            );
          });
        }}
        style={[{ flex: 1 }, style]}
      >
        <BotNativeWorkspace
          openRoster={openRoster}
          initialSelection={initialSelection}
          onReturnToCode={() => close()}
          drawerOpen={drawerOpen}
          onDrawerOpenChange={setDrawerOpen}
          onDirectChatOpenChange={setDirectChatOpen}
          quickAction={quickAction}
          showHiddenChats={showHiddenChats === true}
        />
      </Animated.View>
    </GestureDetector>
  );
}

export function BotChatWorkspace({ selection }: { selection: BotSelection }) {
  return (
    <OpenBotTypography>
      <LeftBotsPage openRoster={false} openingVelocity={0} initialSelection={selection} />
    </OpenBotTypography>
  );
}

export function BotWorkspaceRouteScreen({
  route,
}: StaticScreenProps<
  | {
      openRoster?: boolean;
      openingVelocity?: number;
      quickAction?: "search";
      showHiddenChats?: boolean;
      /** The bot to open on, instead of the last one. */
      selection?: BotSelection;
    }
  | undefined
>) {
  if (Platform.OS !== "ios") return <BotWorkspaceScreen />;
  const candidate = route.params?.quickAction;
  const quickAction = candidate === "search" ? candidate : undefined;
  return (
    <OpenBotTypography>
      <LeftBotsPage
        openRoster={route.params?.openRoster === true || quickAction !== undefined}
        openingVelocity={route.params?.openingVelocity ?? 0}
        quickAction={quickAction}
        showHiddenChats={route.params?.showHiddenChats === true}
        initialSelection={route.params?.selection}
      />
    </OpenBotTypography>
  );
}

function useBotTargets(environmentId?: EnvironmentId) {
  const { selectedTargets, availableTargets } = useSettingsEnvironmentFilter();
  const scoped = useHeldValue(
    availableTargets.find((target) => target.environmentId === environmentId) ?? null,
  );
  const targets = environmentId ? (scoped ? [scoped] : []) : selectedTargets;
  return { targets, connected: availableTargets.length > 0 };
}

function NoBotTargets({ connected, scoped }: { connected: boolean; scoped: boolean }) {
  const gt = useGT();
  return (
    <Text className="text-foreground-muted">
      {scoped
        ? gt`Reconnect this computer to manage its bots.`
        : connected
          ? gt`No computers match this filter.`
          : gt`Connect a computer to run bots on it.`}
    </Text>
  );
}

function BotSettingsScreen({
  environmentId,
  page,
}: {
  environmentId: EnvironmentId | undefined;
  page: BotSettingsPage | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { targets, connected } = useBotTargets(environmentId);
  return (
    <SettingsScreen
      title={page ? messages(BOT_SETTINGS_PAGES[page]) : gt`Bots`}
      menus={environmentId ? undefined : [environmentMenu]}
    >
      <ScreenScrollView
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 py-4"
      >
        {!environmentId && (
          <SettingsSection
            footer={gt`Bots are helpers that remember, follow routines and keep working on their own.`}
          >
            <SettingsRow
              icon="bubble.left.and.bubble.right"
              label={gt`Open bots`}
              onPress={() => navigation.navigate("Bots")}
            />
          </SettingsSection>
        )}
        {targets.map((environment) =>
          page ? (
            <BotComputerSettingsPage
              key={environment.environmentId}
              environment={environment}
              page={page}
            />
          ) : (
            <BotComputerSettings key={environment.environmentId} environment={environment} />
          ),
        )}
        {targets.length === 0 && (
          <NoBotTargets connected={connected} scoped={environmentId !== undefined} />
        )}
        {!page && Platform.OS === "ios" && (
          <SettingsSection title={gt`On this phone`}>
            <SettingsRow
              icon="text.bubble"
              label={gt`Conversations`}
              target="SettingsBotConversations"
            />
            <SettingsRow icon="headphones" label={gt`Voice`} target="SettingsBotVoice" />
            <SettingsRow icon="paintbrush" label={gt`Animations`} target="SettingsBotMotion" />
            <SettingsRow icon="bell.badge" label={gt`Haptics`} target="SettingsBotHaptics" />
          </SettingsSection>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function BotWorkspaceScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { targets, connected } = useBotTargets();
  return (
    <SettingsScreen title={gt`Bots`} menus={[environmentMenu]}>
      <ScreenScrollView
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-5 py-4"
      >
        {targets.map((environment) => (
          <BotWorkspaceEnvironment key={environment.environmentId} environment={environment} />
        ))}
        {targets.length === 0 && <NoBotTargets connected={connected} scoped={false} />}
        <SettingsSection>
          <SettingsRow
            icon="gearshape"
            label={gt`Bot settings`}
            onPress={() => navigation.navigate("SettingsBots")}
          />
        </SettingsSection>
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function BotWorkspaceEnvironment({ environment }: { environment: SettingsTarget }) {
  const gt = useGT();
  const [view, setView] = useState("bots");
  const environmentId = environment.environmentId;
  const navigation = useNavigation();
  const host = useEnvironmentQuery(openbot.status({ environmentId, input: {} }));
  const state = host.data?.state;
  const agents = useEnvironmentQuery(
    state === "ready" ? openbot.agents({ environmentId, input: {} }) : null,
  );
  const canCreate = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId: host.data?.hostId ?? "unavailable",
      request: {
        operation: "agent.create",
        input: {
          name: "permission check",
          description: "",
          initialMessage: gt`permission check`,
        },
      },
    }),
  );
  const error = host.error ?? agents.error;
  const notice = host.data ? botHostNotice(host.data) : null;
  return (
    <SettingsSection title={environment.label}>
      <View className="gap-3 p-4">
        {state !== "ready" && (
          <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
            {host.isPending
              ? gt`Checking…`
              : state === "starting"
                ? gt`Turning on…`
                : (notice ?? gt`Bots on this computer are off. Turn them on in Bot settings.`)}
          </Text>
        )}
        {error && (
          <>
            <Text accessibilityRole="alert" className="text-danger-foreground">
              {error}
            </Text>
            <Button
              label={gt`Try again`}
              size="compact"
              tone="secondary"
              onPress={() => {
                host.refresh();
                agents.refresh();
              }}
            />
          </>
        )}
        {state === "ready" && (
          <View className="flex-row flex-wrap gap-2">
            {["bots", "approvals", "channels", "workflows", "computer"].map((value) => (
              <Button
                key={value}
                size="compact"
                tone={view === value ? "primary" : "secondary"}
                label={
                  value === "bots"
                    ? gt`Bots`
                    : value === "approvals"
                      ? gt`Needs attention`
                      : value === "channels"
                        ? gt`Channels`
                        : value === "workflows"
                          ? gt`Workflows`
                          : gt`This computer`
                }
                onPress={() => setView(value)}
              />
            ))}
          </View>
        )}
        {view === "approvals" && state === "ready" && (
          <BotAttention environmentId={environmentId} />
        )}
        {view === "workflows" && state === "ready" && host.data?.hostId && (
          <BotRoutineTools
            key={`routines:${host.data.hostId}`}
            environmentId={environmentId}
            hostId={host.data.hostId}
          />
        )}
        {view === "workflows" && state === "ready" && host.data?.hostId && (
          <BotWorkflows
            key={`workflows:${host.data.hostId}`}
            environmentId={environmentId}
            hostId={host.data.hostId}
          />
        )}
        {view === "computer" && state === "ready" && host.data?.hostId && (
          <>
            <ComputerEnvironment environmentId={environmentId} hostId={host.data.hostId} />
            <DataEnvironment environmentId={environmentId} hostId={host.data.hostId} />
          </>
        )}
        {view === "channels" && state === "ready" && host.data?.hostId && (
          <BotChannels
            key={`channels:${host.data.hostId}`}
            environmentId={environmentId}
            hostId={host.data.hostId}
          />
        )}
        {view === "bots" && state === "ready" && (
          <>
            <Button
              label={gt`Create bot`}
              icon="plus"
              size="compact"
              disabled={!canCreate || !host.data?.hostId}
              onPress={() => {
                if (host.data?.hostId)
                  navigation.navigate("SettingsBotNew", {
                    environmentId,
                    hostId: host.data.hostId,
                  });
              }}
            />
            {agents.isPending && !agents.data && (
              <Text>
                <T>Loading bots…</T>
              </Text>
            )}
            {agents.data?.length === 0 && (
              <Text className="text-foreground-muted">
                <T>No bots yet. Create one and give it a responsibility.</T>
              </Text>
            )}
            {agents.data?.map((bot) => (
              <ListRow
                key={bot.id}
                label={bot.name}
                description={bot.provider}
                onPress={() =>
                  navigation.navigate("SettingsBotDetail", {
                    environmentId,
                    agentId: bot.id,
                    name: bot.name,
                    hostId: host.data?.hostId,
                  })
                }
              />
            ))}
          </>
        )}
      </View>
    </SettingsSection>
  );
}

export function SettingsBotNewRouteScreen({
  route,
}: StaticScreenProps<{ environmentId: EnvironmentId; hostId: string }>) {
  const gt = useGT();
  const environmentId = route.params.environmentId;
  const expectedHostId = route.params.hostId;
  const host = useEnvironmentQuery(openbot.status({ environmentId, input: {} }));
  const modelsQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId: expectedHostId, request: { operation: "agent.models" } },
    }),
  );
  const statusQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId: expectedHostId, request: { operation: "agent.status" } },
    }),
  );
  const models = providerModels(modelsQuery.data);
  const providers = providerStatus(statusQuery.data);
  const [choice, setChoice] = useState<ProviderChoice>(EMPTY_BOT_PROVIDER_CHOICE);
  const navigation = useNavigation();
  const canAdmin = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId: expectedHostId,
      request: {
        operation: "agent.create",
        input: {
          name: "permission check",
          description: "",
          initialMessage: gt`permission check`,
        },
      },
    }),
  );
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    if (
      busy ||
      host.data?.hostId !== expectedHostId ||
      !models ||
      !providers ||
      !validProviderChoice(models, providers, choice)
    )
      return;
    const request = botCreateRequest(name, instructions, choice);
    if (!request) return;
    setBusy(true);
    setError(null);
    const result = await admin({ environmentId, input: { hostId: expectedHostId, request } });
    if (result._tag === "Failure") setError(atomCommandFailureMessage(result));
    else navigation.goBack();
    setBusy(false);
  };
  const loadError = modelsQuery.error ?? statusQuery.error;
  const moved = host.data !== null && host.data?.hostId !== expectedHostId;
  return (
    <SettingsScreen title={gt`Create bot`}>
      <ScreenScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-5 py-4"
      >
        <View className="gap-2">
          <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
            <T>Name</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt`Bot name`}
            defaultValue=""
            onChangeText={setName}
            maxLength={80}
            className="min-h-12 rounded-xl bg-grouped-card p-3"
          />
        </View>
        <View className="gap-2">
          <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
            <T>What it’s for</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt`What this bot is for`}
            defaultValue=""
            onChangeText={setInstructions}
            maxLength={2000}
            multiline
            textAlignVertical="top"
            className="min-h-32 rounded-xl bg-grouped-card p-3"
          />
        </View>
        <BotProviderChoice
          value={choice}
          onChange={setChoice}
          models={models ?? []}
          providers={providers ?? []}
          disabled={busy || !canAdmin || models === null || providers === null}
        />
        <SettingsSection>
          <ListRow
            icon="person.crop.circle"
            label={gt`Models and accounts`}
            onPress={() =>
              navigation.navigate("SettingsBotProviders", { environmentId, hostId: expectedHostId })
            }
          />
        </SettingsSection>
        {(loadError || moved) && (
          <>
            <Text accessibilityRole="alert" className="text-danger-foreground">
              {loadError ?? gt`This computer’s bots restarted. Go back and try again.`}
            </Text>
            {loadError && (
              <Button
                label={gt`Try again`}
                tone="secondary"
                onPress={() => {
                  modelsQuery.refresh();
                  statusQuery.refresh();
                }}
              />
            )}
          </>
        )}
        {error && (
          <Text accessibilityRole="alert" className="text-danger-foreground">
            {error}
          </Text>
        )}
        <Button
          label={gt`Create bot`}
          loading={busy}
          disabled={
            !canAdmin ||
            !name.trim() ||
            !instructions.trim() ||
            !models ||
            !providers ||
            !validProviderChoice(models, providers, choice) ||
            host.data?.hostId !== expectedHostId
          }
          onPress={() => void create()}
        />
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          <T>The bot introduces itself right away, using the model you picked.</T>
        </Text>
      </ScreenScrollView>
    </SettingsScreen>
  );
}

export function SettingsBotDetailRouteScreen({
  route,
}: StaticScreenProps<{
  environmentId: EnvironmentId;
  agentId: string;
  name: string;
  hostId?: string;
}>) {
  return (
    <BotDetail key={`${route.params.environmentId}:${route.params.agentId}`} {...route.params} />
  );
}
export function SettingsBotProvidersRouteScreen({
  route,
}: StaticScreenProps<{ environmentId: EnvironmentId; hostId: string }>) {
  const gt = useGT();
  return (
    <SettingsScreen title={gt`Models and accounts`}>
      <ScreenScrollView
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 py-4"
      >
        <BotProviderSetup
          key={route.params.hostId}
          environmentId={route.params.environmentId}
          hostId={route.params.hostId}
        />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
