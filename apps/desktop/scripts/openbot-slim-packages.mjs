/** Packages the managed engine imports from node_modules, because they hold native code or WASM. */
export const EXTERNAL_PACKAGES = [
  "@1password/sdk-core",
  "@anthropic-ai/claude-agent-sdk",
  "@indutny/simple-windows-notifications",
  "@jitl/quickjs-wasmfile-release-sync",
  "@lydell/node-pty",
  "koffi",
  "ws",
];

/** Everything kept in node_modules. A name also covers the packages below it. */
export const SHIPPED_PACKAGES = [
  ...EXTERNAL_PACKAGES,
  "@jitl/quickjs-ffi-types",
  "@koromix",
  "@lydell",
  // Its code is bundled. OpenBot reads its images by path.
  "@norbert_bodziony/bloub",
  // Needed by @indutny/simple-windows-notifications.
  "bindings",
  "file-uri-to-path",
];

/** Optional packages upstream does not ship either. Importing them fails and is handled there. */
export const ABSENT_PACKAGES = [
  "audio-decode",
  "bufferutil",
  "jimp",
  "link-preview-js",
  "sharp",
  "utf-8-validate",
  "x11",
];
