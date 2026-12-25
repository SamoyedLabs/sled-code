import { msg } from "gt-i18n";
import { BotGroupChatRoute, BotGroupsRoute } from "mobile:features/bots/BotGroupChat";
import { BotLibraryRoute } from "mobile:features/bots/BotLibrary";
import { BotNotificationRouteScreen } from "mobile:features/bots/BotNotificationRouteScreen";
import { BotPinnedMessagesRoute } from "mobile:features/bots/BotPinnedMessages";
import {
  BotWorkspaceRouteScreen,
  SettingsBotDetailRouteScreen,
  SettingsBotNewRouteScreen,
  SettingsBotProvidersRouteScreen,
  SettingsBotsRouteScreen,
} from "mobile:features/bots/BotsRouteScreen";
import { BotAgentThreadRoute, BotThreadsRoute } from "mobile:features/bots/BotThreadsRoute";
import {
  BotScheduleRoute,
  BotWorkspaceUtilityRoute,
} from "mobile:features/bots/BotWorkspaceUtility";
import { BotBrowserRoute } from "mobile:features/settings/BotBrowser";
import { SettingsAppLockRouteScreen } from "mobile:features/settings/SettingsAppLockRouteScreen";
import { SettingsBotConversationsRouteScreen } from "mobile:features/settings/SettingsBotConversationsRouteScreen";
import {
  SettingsBotHapticsRouteScreen,
  SettingsBotMotionRouteScreen,
} from "mobile:features/settings/SettingsBotFeedbackRouteScreen";
import { SettingsBotQuickActionsRouteScreen } from "mobile:features/settings/SettingsBotQuickActionsRouteScreen";
import { SettingsBotVoiceRouteScreen } from "mobile:features/settings/SettingsBotVoiceRouteScreen";
import type { SharedMobileScreen } from "mobile:screens";

import type { MessageResolver } from "../../i18n/messages.ts";
import type { SheetStackNavigationOptions } from "../../navigation/createSheetStackNavigator.tsx";
import type { SharedSettingsRoutes } from "../../routes.ts";
import { View } from "../../shared-screens/host/react-native/View.tsx";

/** React Navigation paints apps/mobile's screens; this one has no background of its own. */
const BotPinnedMessages: SharedMobileScreen = (props) => (
  <View className="flex-1 bg-sheet-solid">
    <BotPinnedMessagesRoute {...props} />
  </View>
);

export interface SharedScreen<Name extends string = string> {
  readonly name: Name;
  readonly component: SharedMobileScreen;
  readonly options: SheetStackNavigationOptions;
}

/** The Settings pages Sled adds to apps/mobile. The Bots layer holds them too. */
export const sharedSettingsScreens = (
  m: MessageResolver,
): ReadonlyArray<SharedScreen<keyof SharedSettingsRoutes>> => [
  { name: "SettingsBots", component: SettingsBotsRouteScreen, options: { title: m(msg("Bots")) } },
  {
    name: "SettingsBotNew",
    component: SettingsBotNewRouteScreen,
    options: { title: m(msg("Create bot")) },
  },
  {
    name: "SettingsBotDetail",
    component: SettingsBotDetailRouteScreen,
    options: { title: m(msg("Bot")) },
  },
  {
    name: "SettingsBotProviders",
    component: SettingsBotProvidersRouteScreen,
    options: { title: m(msg("Bot providers")) },
  },
  {
    name: "SettingsBotVoice",
    component: SettingsBotVoiceRouteScreen,
    options: { title: m(msg("Bot voice")) },
  },
  {
    name: "SettingsBotConversations",
    component: SettingsBotConversationsRouteScreen,
    options: { title: m(msg("Bot conversations")) },
  },
  {
    name: "SettingsBotQuickActions",
    component: SettingsBotQuickActionsRouteScreen,
    options: { title: m(msg("Quick actions")) },
  },
  {
    name: "SettingsBotMotion",
    component: SettingsBotMotionRouteScreen,
    options: { title: m(msg("Animations")) },
  },
  {
    name: "SettingsBotHaptics",
    component: SettingsBotHapticsRouteScreen,
    options: { title: m(msg("Haptics")) },
  },
  {
    name: "SettingsAppLock",
    component: SettingsAppLockRouteScreen,
    options: { title: m(msg("App Lock")) },
  },
];

export const botScreens = (m: MessageResolver): ReadonlyArray<SharedScreen> => [
  {
    name: "Bots",
    component: BotWorkspaceRouteScreen,
    options: { title: m(msg("Bots")), presentation: "overlay", headerShown: false },
  },
  {
    name: "BotNotification",
    component: BotNotificationRouteScreen,
    options: { title: m(msg("Bot notification")), presentation: "overlay", headerShown: false },
  },
  // A notification about one task, routine or channel, which apps/mobile pushes instead.
  {
    name: "BotTargetNotification",
    component: BotNotificationRouteScreen,
    options: { title: m(msg("Bot notification")) },
  },
  {
    name: "BotGroupChat",
    component: BotGroupChatRoute,
    options: { title: m(msg("Group chat")), headerShown: false },
  },
  { name: "BotGroups", component: BotGroupsRoute, options: { title: m(msg("Group chats")) } },
  { name: "BotThreads", component: BotThreadsRoute, options: { title: m(msg("Threads")) } },
  { name: "BotAgentThread", component: BotAgentThreadRoute, options: { title: m(msg("Thread")) } },
  { name: "BotBrowser", component: BotBrowserRoute, options: { title: m(msg("Browser")) } },
  { name: "BotLibrary", component: BotLibraryRoute, options: { title: m(msg("Library")) } },
  {
    name: "BotPinnedMessages",
    component: BotPinnedMessages,
    options: {
      title: m(msg("Pinned messages")),
      presentation: "formSheet",
      sheetDetents: [0.6, 0.85],
    },
  },
  { name: "BotWorkspaceUtility", component: BotWorkspaceUtilityRoute, options: {} },
  { name: "BotSchedule", component: BotScheduleRoute, options: { title: m(msg("Routines")) } },
  ...sharedSettingsScreens(m),
];
