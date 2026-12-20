import { SLED_CONNECT_AUTH } from "@t3tools/shared/sledConnectConfig";
import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";

declare const __T3CODE_BUILD_RELAY_URL__: string | undefined;
declare const __T3CODE_BUILD_CLERK_PUBLISHABLE_KEY__: string | undefined;
declare const __T3CODE_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__: string | undefined;

export function readBuildTimeValue(value: string | undefined): string {
  return typeof value === "undefined" ? "" : value.trim();
}

export const buildTimeRelayUrl =
  typeof __T3CODE_BUILD_RELAY_URL__ === "undefined"
    ? ""
    : (normalizeSecureRelayUrl(__T3CODE_BUILD_RELAY_URL__) ?? "");

export const buildTimeClerkPublishableKey =
  readBuildTimeValue(
    typeof __T3CODE_BUILD_CLERK_PUBLISHABLE_KEY__ === "undefined"
      ? undefined
      : __T3CODE_BUILD_CLERK_PUBLISHABLE_KEY__,
  ) || SLED_CONNECT_AUTH.publishableKey;

export const buildTimeClerkCliOAuthClientId =
  readBuildTimeValue(
    typeof __T3CODE_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__ === "undefined"
      ? undefined
      : __T3CODE_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__,
  ) || SLED_CONNECT_AUTH.cliOAuthClientId;

export const hasCloudPublicConfig = Boolean(
  (normalizeSecureRelayUrl(process.env.T3CODE_RELAY_URL ?? "") ?? buildTimeRelayUrl) &&
  (process.env.T3CODE_CLERK_PUBLISHABLE_KEY?.trim() || buildTimeClerkPublishableKey) &&
  (process.env.T3CODE_CLERK_CLI_OAUTH_CLIENT_ID?.trim() || buildTimeClerkCliOAuthClientId),
);
