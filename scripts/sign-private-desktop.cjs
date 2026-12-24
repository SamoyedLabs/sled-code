#!/usr/bin/env node
// Sign the complete private Electron artifact with the same local identity as its helper.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const desktopEntitlements = path.join(root, "apps/desktop/resources/mac/entitlements.plist");
const openbotEntitlements = path.join(
  root,
  "apps/desktop/resources/mac/openbot-entitlements.plist",
);

const pluginEntitlements = [
  "com.apple.security.cs.allow-unsigned-executable-memory",
  "com.apple.security.cs.disable-library-validation",
];

function isScopedElectronHelper(filePath) {
  return (
    filePath.includes("(GPU).app") ||
    filePath.includes("(Renderer).app") ||
    filePath.includes("(Plugin).app")
  );
}

function optionsForPrivateDesktopFile(filePath, upstreamOptionsForFile) {
  if (filePath.includes("/Contents/Resources/openbot/OpenBot.app")) {
    return {
      hardenedRuntime: true,
      timestamp: "none",
      entitlements: openbotEntitlements,
    };
  }
  if (isScopedElectronHelper(filePath)) {
    return {
      hardenedRuntime: true,
      timestamp: "none",
      // osx-sign 2 also grants this helper allow-jit by default; it has never needed it.
      ...(filePath.includes("(Plugin).app") ? { entitlements: pluginEntitlements } : {}),
    };
  }
  const upstreamEntitlements = upstreamOptionsForFile?.(filePath)?.entitlements;
  return {
    hardenedRuntime: true,
    timestamp: "none",
    entitlements: upstreamEntitlements ?? desktopEntitlements,
  };
}

async function signPrivateApp({ app, optionsForFile: upstreamOptionsForFile }) {
  const identity = process.env.T3_REMOTE_SIGNING_IDENTITY;
  if (!identity || identity === "-")
    throw new Error("Set T3_REMOTE_SIGNING_IDENTITY to your Apple development identity.");
  const { sign } = await import("@electron/osx-sign");
  await sign({
    app,
    identity,
    platform: "darwin",
    type: "development",
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    batchCodesignCalls: true,
    optionsForFile: (filePath) => optionsForPrivateDesktopFile(filePath, upstreamOptionsForFile),
  });
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
}

signPrivateApp.desktopEntitlements = desktopEntitlements;
signPrivateApp.openbotEntitlements = openbotEntitlements;
signPrivateApp.optionsForPrivateDesktopFile = optionsForPrivateDesktopFile;

module.exports = signPrivateApp;

if (require.main === module) {
  const archive = path.resolve(process.argv[2]);
  if (!archive.endsWith(".zip")) throw new Error("Expected the private desktop ZIP.");
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "t3-private-sign-"));
  const output = `${archive}.signed.zip`;
  (async () => {
    try {
      execFileSync("/usr/bin/ditto", ["-x", "-k", archive, temporary]);
      const apps = fs.readdirSync(temporary).filter((name) => name.endsWith(".app"));
      if (apps.length !== 1) throw new Error("Expected one desktop app in the ZIP.");
      const app = path.join(temporary, apps[0]);
      await signPrivateApp({ app });
      execFileSync("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, output]);
      fs.renameSync(output, archive);
      console.log(
        "PASS: complete private desktop signed and verified; public distribution still requires Developer ID and notarization.",
      );
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
      fs.rmSync(output, { force: true });
    }
  })().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
