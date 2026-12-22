import { SLED_CONNECT_AUTH } from "@t3tools/shared/sledConnectConfig";

// Production Sled Connect public configuration, the same values the store builds embed.
export const CLERK_PUBLISHABLE_KEY = SLED_CONNECT_AUTH.publishableKey;
export const CLERK_RELAY_JWT_TEMPLATE = SLED_CONNECT_AUTH.jwtTemplate;
export const RELAY_URL = "https://connect.samoyedlabs.com";
