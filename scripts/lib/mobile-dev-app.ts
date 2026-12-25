/** The `apps/mobile` development build. Must match `VARIANT_CONFIG.development` in its app.config.ts. */
export const MOBILE_DEV_APP = {
  id: "com.samoyedlabs.sled.dev",
  scheme: "sled-dev",
  /** Expo names the Xcode project, scheme and .app after the app name without its space. */
  xcodeName: "SledDev",
} as const;
