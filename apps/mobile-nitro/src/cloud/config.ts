import { PERSONAL_RELAY_STORAGE_KEY, personalRelayUrl } from "@t3tools/shared/sledConnect";
import { SLED_CONNECT_AUTH } from "@t3tools/shared/sledConnectConfig";

import { Storage } from "../shared-screens/host/expo-sqlite/kv-store.ts";

// Production Sled Connect public configuration, the same values the store builds embed.
export const CLERK_PUBLISHABLE_KEY = SLED_CONNECT_AUTH.publishableKey;
export const CLERK_RELAY_JWT_TEMPLATE = SLED_CONNECT_AUTH.jwtTemplate;

const personalRelay = Storage.getItemSync(PERSONAL_RELAY_STORAGE_KEY);
/** Fixed for the life of the JavaScript runtime, so saving another relay reloads the app. */
export const RELAY_URL = personalRelay
  ? personalRelayUrl(personalRelay)
  : "https://connect.samoyedlabs.com";

export function savePersonalRelayUrl(value: string): void {
  Storage.setItemSync(PERSONAL_RELAY_STORAGE_KEY, personalRelayUrl(value));
}
