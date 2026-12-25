import Constants from "expo-constants";
import { Platform } from "react-native";
import { supportsAndroidAgentNotifications } from "./androidNotifications";

export function isAgentAwarenessEnabled() {
  return Constants.expoConfig?.extra?.sledConnectNotifications === true;
}

export function supportsAgentAwarenessPush() {
  if (!isAgentAwarenessEnabled()) return false;
  return Platform.OS === "android" ? supportsAndroidAgentNotifications() : Platform.OS === "ios";
}

/** Personal-team builds ship without the widget extension that draws Live Activities. */
export function supportsRemoteLiveActivities() {
  return (
    isAgentAwarenessEnabled() &&
    Platform.OS === "ios" &&
    Constants.expoConfig?.extra?.iosPersonalTeamBuild !== true
  );
}
