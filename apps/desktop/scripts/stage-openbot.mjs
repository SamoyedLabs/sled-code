/* oxlint-disable t3code/no-global-process-runtime -- Build script runs outside the Effect runtime. */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

const UPSTREAM_REPO = "https://github.com/openbot-hub/openbot";

const TARGETS = {
  v2: {
    manifestRelative: "apps/server/src/openbot/upstream/integration/sled-integration-v2.json",
    patchRelative: "apps/server/src/openbot/upstream/integration/sled-integration-v2.patch",
    entry: "main/start.js",
    tagFallback: null,
    baseArchiveSha256: {
      arm64: "c174e5b5b051905dd86a979af2eb101205e8ba7cbcc3ea8eee7be77be239cb4f",
      x64: "92eb0022070a3f14ce6328858224e2535fc16482725463433eee3c4ee1e62698",
    },
  },
  v1: {
    manifestRelative: "apps/server/src/openbot/upstream/integration/sled-integration-v1.json",
    patchRelative: "apps/server/src/openbot/upstream/integration/sled-integration-v1.patch",
    entry: "main/index.js",
    tagFallback: "7377448ea6a1f3b0bcee8987f73680ed8d49c891",
    baseArchiveSha256: {
      arm64: "7537c3f3d7364bef996eb458837d203cd1835dbbf52a9355da815e219dbb31f7",
      x64: "7cda3b7144d2fd8fe63fd86afbea9f32f89ddd875754d92c3a50189d931ff2fc",
    },
  },
};

const { values } = NodeUtil.parseArgs({
  options: {
    output: { type: "string" },
    arch: { type: "string", default: process.arch },
    target: { type: "string", default: "v2" },
    "cache-dir": { type: "string" },
    "github-env": { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    force: { type: "boolean", default: false },
  },
});

if (process.platform !== "darwin") {
  // Bundled OpenBot currently supports macOS .app builds only; skip cleanly on other platforms.
  process.exit(0);
}

const targetKey = values.target;
if (targetKey !== "v1" && targetKey !== "v2") {
  throw new Error(`Unsupported --target ${String(targetKey)}; expected "v2" or "v1".`);
}
const target = TARGETS[targetKey];

const arch = values.arch;
if (arch !== "arm64" && arch !== "x64") {
  throw new Error(`Unsupported macOS --arch ${String(arch)}; expected "arm64" or "x64".`);
}

const repoRoot = NodeURL.fileURLToPath(new URL("../../..", import.meta.url));
const manifestPath = NodePath.join(repoRoot, target.manifestRelative);
const patchPath = NodePath.join(repoRoot, target.patchRelative);
const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8"));
const version = String(manifest.version ?? "").trim();
const upstreamCommit = String(manifest.upstreamCommit ?? "").trim();
const expectedPatchSha256 = String(manifest.patchSha256 ?? "").trim();
const expectedBaseArchiveSha256 = target.baseArchiveSha256[arch];

if (
  !version ||
  !/^[a-f0-9]{40}$/.test(upstreamCommit) ||
  !/^[a-f0-9]{64}$/.test(expectedPatchSha256)
) {
  throw new Error(`Invalid OpenBot integration manifest at ${manifestPath}.`);
}

const outputDir = NodePath.resolve(
  values.output ?? NodePath.join(repoRoot, ".tools", "openbot-runtime", `v${version}-${arch}`),
);
const cacheDir = NodePath.resolve(
  values["cache-dir"] ?? NodePath.join(repoRoot, ".tools", "openbot-cache"),
);
const outputApp = NodePath.join(outputDir, "OpenBot.app");
const outputManifest = NodePath.join(outputDir, "runtime-manifest.json");

const sha256Buffer = (bytes) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");
const sha256File = (filePath) => sha256Buffer(NodeFS.readFileSync(filePath));

const log = (message) => {
  if (!values.json) {
    process.stderr.write(`[stage-openbot] ${message}\n`);
  }
};

const run = (command, args, options = {}) => {
  const result = NodeChildProcess.spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = [result.stderr, result.stdout].filter(Boolean).join("\n").trim();
    throw new Error(
      `Command failed (${result.status}): ${command} ${args.join(" ")}${detail ? `\n${detail.slice(-4000)}` : ""}`,
    );
  }
  return (result.stdout ?? "").trim();
};

const resolveAsarCli = () => {
  const desktopRequire = NodeModule.createRequire(
    NodePath.join(repoRoot, "apps/desktop/package.json"),
  );
  const builderRequire = NodeModule.createRequire(
    desktopRequire.resolve("electron-builder/package.json"),
  );
  const libRequire = NodeModule.createRequire(
    builderRequire.resolve("app-builder-lib/package.json"),
  );
  const asarPkgPath = libRequire.resolve("@electron/asar/package.json");
  const asarPkg = JSON.parse(NodeFS.readFileSync(asarPkgPath, "utf8"));
  const binRel = typeof asarPkg.bin === "string" ? asarPkg.bin : asarPkg.bin?.asar;
  if (!binRel) throw new Error("Unable to locate @electron/asar CLI binary.");
  return NodePath.resolve(NodePath.dirname(asarPkgPath), binRel);
};

const resolveBunExecutable = () => {
  const probe = NodeChildProcess.spawnSync("bun", ["--version"], { encoding: "utf8" });
  if (probe.status === 0) return "bun";
  const homeBun = NodePath.join(NodeOS.homedir(), ".bun", "bin", "bun");
  if (NodeFS.existsSync(homeBun)) return homeBun;
  throw new Error("bun is required to build the patched OpenBot runtime.");
};

const computeAsarHeaderSha256 = (asarPath) => {
  const raw = NodeFS.readFileSync(asarPath);
  const headerSize = raw.readUInt32LE(12);
  if (headerSize <= 0 || headerSize > raw.length - 16) {
    throw new Error(`Invalid ASAR header size in ${asarPath}`);
  }
  return sha256Buffer(raw.subarray(16, 16 + headerSize));
};

const verifyStagedBundle = () => {
  if (!NodeFS.existsSync(outputApp) || !NodeFS.existsSync(outputManifest)) return null;
  try {
    const saved = JSON.parse(NodeFS.readFileSync(outputManifest, "utf8"));
    if (
      saved.version !== version ||
      saved.arch !== arch ||
      saved.upstreamCommit !== upstreamCommit ||
      saved.patchSha256 !== expectedPatchSha256 ||
      saved.baseArchiveSha256 !== expectedBaseArchiveSha256 ||
      saved.backgroundApp !== true ||
      typeof saved.asarSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(saved.asarSha256)
    ) {
      return null;
    }
    const asarPath = NodePath.join(outputApp, "Contents", "Resources", "app.asar");
    const execPath = NodePath.join(outputApp, "Contents", "MacOS", "OpenBot");
    const plistPath = NodePath.join(outputApp, "Contents", "Info.plist");
    if (
      !NodeFS.existsSync(asarPath) ||
      !NodeFS.existsSync(execPath) ||
      !NodeFS.existsSync(plistPath)
    ) {
      return null;
    }
    const actualAsarSha256 = sha256File(asarPath);
    if (actualAsarSha256 !== saved.asarSha256) return null;
    const actualHeaderSha256 = computeAsarHeaderSha256(asarPath);
    const plistHeaderHash = run("/usr/libexec/PlistBuddy", [
      "-c",
      "Print :ElectronAsarIntegrity:Resources/app.asar:hash",
      plistPath,
    ]);
    if (plistHeaderHash !== actualHeaderSha256) return null;
    const lsuiElement = run("/usr/libexec/PlistBuddy", ["-c", "Print :LSUIElement", plistPath]);
    if (lsuiElement !== "true" && lsuiElement !== "1") return null;
    run("/usr/bin/codesign", ["--verify", "--deep", "--strict", outputApp]);
    return saved;
  } catch {
    return null;
  }
};

const emitResult = (saved) => {
  const payload = {
    bundlePath: outputApp,
    executablePath: NodePath.join(outputApp, "Contents", "MacOS", "OpenBot"),
    manifestPath: outputManifest,
    version: saved.version,
    arch: saved.arch,
    upstreamCommit: saved.upstreamCommit,
    patchSha256: saved.patchSha256,
    baseArchiveSha256: saved.baseArchiveSha256,
    asarSha256: saved.asarSha256,
    asarHeaderSha256: saved.asarHeaderSha256,
  };
  if (values["github-env"] && process.env.GITHUB_ENV) {
    NodeFS.appendFileSync(
      process.env.GITHUB_ENV,
      `T3CODE_DESKTOP_OPENBOT_BUNDLE=${payload.bundlePath}\nT3CODE_DESKTOP_OPENBOT_ASAR_SHA256=${payload.asarSha256}\n`,
    );
  }
  if (values.json) {
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } else {
    log(`Ready: ${payload.bundlePath} (v${payload.version}, asarSha256=${payload.asarSha256})`);
  }
};

const verifyFileMap = (rootDir, fileMap, label) => {
  for (const [relativePath, expectedHash] of Object.entries(fileMap ?? {})) {
    const fullPath = NodePath.join(rootDir, relativePath);
    if (expectedHash === null) {
      if (NodeFS.existsSync(fullPath)) {
        throw new Error(`${label} mismatch: expected ${relativePath} to be absent.`);
      }
      continue;
    }
    if (!NodeFS.existsSync(fullPath)) {
      throw new Error(`${label} mismatch: missing ${relativePath}.`);
    }
    const actualHash = sha256File(fullPath);
    if (actualHash !== expectedHash) {
      throw new Error(
        `${label} mismatch for ${relativePath}: expected ${expectedHash}, got ${actualHash}.`,
      );
    }
  }
};

const actualPatchSha256 = sha256File(patchPath);
if (actualPatchSha256 !== expectedPatchSha256) {
  throw new Error(
    `Patch SHA-256 mismatch for ${patchPath}: expected ${expectedPatchSha256}, got ${actualPatchSha256}.`,
  );
}

if (!values.force) {
  const cached = verifyStagedBundle();
  if (cached) {
    log(`Reusing verified cached OpenBot.app v${version} (${arch}).`);
    emitResult(cached);
    process.exit(0);
  }
}

const asarCli = resolveAsarCli();
const bun = resolveBunExecutable();
NodeFS.mkdirSync(cacheDir, { recursive: true });

const archiveName = `OpenBot-${version}-${arch}.zip`;
const cachedArchive = NodePath.join(cacheDir, archiveName);
const archiveUrl = `${UPSTREAM_REPO}/releases/download/v${version}/${archiveName}`;

if (!NodeFS.existsSync(cachedArchive) || sha256File(cachedArchive) !== expectedBaseArchiveSha256) {
  log(`Downloading ${archiveUrl}...`);
  const tmpDownload = `${cachedArchive}.${process.pid}.tmp`;
  try {
    run("curl", ["-fsSL", "--retry", "3", "--max-time", "600", "-o", tmpDownload, archiveUrl]);
    const downloadedSha = sha256File(tmpDownload);
    if (downloadedSha !== expectedBaseArchiveSha256) {
      throw new Error(
        `Base archive SHA-256 mismatch for ${archiveName}: expected ${expectedBaseArchiveSha256}, got ${downloadedSha}.`,
      );
    }
    NodeFS.renameSync(tmpDownload, cachedArchive);
  } finally {
    NodeFS.rmSync(tmpDownload, { force: true });
  }
} else {
  log(`Using cached verified ${archiveName}.`);
}

const workspace = NodeFS.mkdtempSync(
  NodePath.join(NodeOS.tmpdir(), `sled-stage-openbot-${version}-`),
);
try {
  const sourceDir = NodePath.join(workspace, "source");
  NodeFS.mkdirSync(sourceDir, { recursive: true });
  const fetchRef = target.tagFallback ?? upstreamCommit;
  log(`Fetching ${UPSTREAM_REPO} @ ${fetchRef}...`);
  run("git", ["init", "-q"], { cwd: sourceDir });
  run("git", ["remote", "add", "origin", `${UPSTREAM_REPO}.git`], { cwd: sourceDir });
  run("git", ["fetch", "--depth", "1", "origin", fetchRef], { cwd: sourceDir });
  run("git", ["checkout", "--detach", "FETCH_HEAD"], { cwd: sourceDir });

  log("Verifying pinned upstream base files...");
  verifyFileMap(sourceDir, manifest.baseFiles, "baseFiles");

  log(`Applying ${NodePath.basename(patchPath)}...`);
  run("git", ["apply", "--check", patchPath], { cwd: sourceDir });
  run("git", ["apply", patchPath], { cwd: sourceDir });

  log("Verifying patched source files...");
  verifyFileMap(sourceDir, manifest.patchedFiles, "patchedFiles");

  const buildEnv = {
    ...process.env,
    ELECTRON_SKIP_BINARY_DOWNLOAD: "1",
    CI: "true",
  };
  delete buildEnv.ELECTRON_RUN_AS_NODE;

  log("Installing patched OpenBot build dependencies with bun...");
  run(bun, ["install", "--frozen-lockfile"], { cwd: sourceDir, env: buildEnv, timeout: 900_000 });

  log("Building patched OpenBot out/ with electron-vite...");
  run(bun, ["node_modules/electron-vite/bin/electron-vite.js", "build"], {
    cwd: sourceDir,
    env: buildEnv,
    timeout: 900_000,
  });

  const builtOut = NodePath.join(sourceDir, "out");
  for (const requiredRel of [
    target.entry,
    ...(targetKey === "v2" ? ["main/index.js"] : []),
    "preload/index.cjs",
    "renderer/index.html",
  ]) {
    if (!NodeFS.existsSync(NodePath.join(builtOut, requiredRel))) {
      throw new Error(`Expected built output file missing: out/${requiredRel}`);
    }
  }

  log(`Repacking OpenBot.app from verified ${archiveName}...`);
  const baseDir = NodePath.join(workspace, "base");
  run("/usr/bin/ditto", ["-x", "-k", cachedArchive, baseDir]);
  const appDir = NodePath.join(baseDir, "OpenBot.app");
  const resourcesDir = NodePath.join(appDir, "Contents", "Resources");
  const appAsar = NodePath.join(resourcesDir, "app.asar");
  const payloadDir = NodePath.join(workspace, "payload");

  run(process.execPath, [asarCli, "extract", appAsar, payloadDir]);
  const pkgMeta = JSON.parse(
    NodeFS.readFileSync(NodePath.join(payloadDir, "package.json"), "utf8"),
  );
  if (
    pkgMeta.name !== "openbot" ||
    pkgMeta.version !== version ||
    pkgMeta.main !== `./out/${target.entry}`
  ) {
    throw new Error(
      `Unexpected base OpenBot package metadata: name=${pkgMeta.name}, version=${pkgMeta.version}, main=${pkgMeta.main}.`,
    );
  }

  NodeFS.rmSync(NodePath.join(payloadDir, "out"), { recursive: true, force: true });
  NodeFS.cpSync(builtOut, NodePath.join(payloadDir, "out"), { recursive: true });

  NodeFS.rmSync(appAsar, { force: true });
  NodeFS.rmSync(`${appAsar}.unpacked`, { recursive: true, force: true });
  run(process.execPath, [
    asarCli,
    "pack",
    payloadDir,
    appAsar,
    "--unpack",
    "**/*",
    "--unpack-dir",
    "**",
  ]);

  const asarSha256 = sha256File(appAsar);
  const asarHeaderSha256 = computeAsarHeaderSha256(appAsar);
  const plistPath = NodePath.join(appDir, "Contents", "Info.plist");

  run("/usr/libexec/PlistBuddy", [
    "-c",
    `Set :ElectronAsarIntegrity:Resources/app.asar:hash ${asarHeaderSha256}`,
    plistPath,
  ]);
  const verifiedHash = run("/usr/libexec/PlistBuddy", [
    "-c",
    "Print :ElectronAsarIntegrity:Resources/app.asar:hash",
    plistPath,
  ]);
  if (verifiedHash !== asarHeaderSha256) {
    throw new Error("Failed to update ElectronAsarIntegrity hash in OpenBot Info.plist.");
  }
  const verifiedAlgo = run("/usr/libexec/PlistBuddy", [
    "-c",
    "Print :ElectronAsarIntegrity:Resources/app.asar:algorithm",
    plistPath,
  ]);
  if (verifiedAlgo !== "SHA256") {
    throw new Error(`Unexpected ElectronAsarIntegrity algorithm: ${verifiedAlgo}`);
  }

  // Suppress Dock icon when Sled launches OpenBot as a managed local-server child.
  run("/usr/bin/plutil", ["-replace", "LSUIElement", "-bool", "true", plistPath]);
  // Strip upstream vendor's provisioning profile so Sled's outer macOS signing doesn't conflict with it.
  NodeFS.rmSync(NodePath.join(appDir, "Contents", "embedded.provisionprofile"), { force: true });
  run("/usr/bin/codesign", ["--force", "--sign", "-", appDir]);
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", appDir]);

  NodeFS.mkdirSync(outputDir, { recursive: true });
  const stagedTempApp = NodePath.join(outputDir, `.OpenBot.app.${process.pid}.tmp`);
  NodeFS.rmSync(stagedTempApp, { recursive: true, force: true });
  run("/usr/bin/ditto", [appDir, stagedTempApp]);
  NodeFS.rmSync(outputApp, { recursive: true, force: true });
  NodeFS.renameSync(stagedTempApp, outputApp);

  const savedManifest = {
    version,
    arch,
    upstreamCommit,
    patchSha256: expectedPatchSha256,
    baseArchiveSha256: expectedBaseArchiveSha256,
    asarSha256,
    asarHeaderSha256,
    backgroundApp: true,
  };
  const tmpManifest = `${outputManifest}.${process.pid}.tmp`;
  NodeFS.writeFileSync(tmpManifest, JSON.stringify(savedManifest, null, 2) + "\n", { mode: 0o644 });
  NodeFS.renameSync(tmpManifest, outputManifest);

  const verified = verifyStagedBundle();
  if (!verified) {
    throw new Error("Staged OpenBot.app failed post-staging verification.");
  }
  emitResult(verified);
} finally {
  NodeFS.rmSync(workspace, { recursive: true, force: true });
}
