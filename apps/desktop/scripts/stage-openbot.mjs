/* oxlint-disable t3code/no-global-process-runtime -- Build script runs outside the Effect runtime. */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { EXTERNAL_PACKAGES, SHIPPED_PACKAGES } from "./openbot-slim-packages.mjs";

const UPSTREAM_REPO = "https://github.com/openbot-hub/openbot";
// Older Bun releases cannot read the lockfile format used by upstream OpenBot (1.3.14 fails).
const MIN_BUN = { major: 1, minor: 5 };
// Bump when repacking changes so cached runtimes from an older script are rebuilt.
const RUNTIME_LAYOUT = 3;

const TARGETS = {
  v2: {
    manifestRelative: "apps/server/src/openbot/upstream/integration/sled-integration-v2.json",
    patchRelative: "apps/server/src/openbot/upstream/integration/sled-integration-v2.patch",
    entry: "main/start.js",
    // The managed engine bundles its dependencies and leaves out pages only OpenBot's own window uses.
    slim: true,
    tagFallback: null,
    baseArchive: {
      darwin: {
        arm64: {
          suffix: "arm64.zip",
          sha256: "c174e5b5b051905dd86a979af2eb101205e8ba7cbcc3ea8eee7be77be239cb4f",
        },
        x64: {
          suffix: "x64.zip",
          sha256: "92eb0022070a3f14ce6328858224e2535fc16482725463433eee3c4ee1e62698",
        },
      },
      win32: {
        x64: {
          suffix: "x64.exe",
          sha256: "999beb1e13d952c837b4c3001f65e525b6f7891dd4853fbad178148ab8f6ff96",
        },
      },
    },
  },
  v1: {
    manifestRelative: "apps/server/src/openbot/upstream/integration/sled-integration-v1.json",
    patchRelative: "apps/server/src/openbot/upstream/integration/sled-integration-v1.patch",
    entry: "main/index.js",
    slim: false,
    tagFallback: "7377448ea6a1f3b0bcee8987f73680ed8d49c891",
    baseArchive: {
      darwin: {
        arm64: {
          suffix: "arm64.zip",
          sha256: "7537c3f3d7364bef996eb458837d203cd1835dbbf52a9355da815e219dbb31f7",
        },
        x64: {
          suffix: "x64.zip",
          sha256: "7cda3b7144d2fd8fe63fd86afbea9f32f89ddd875754d92c3a50189d931ff2fc",
        },
      },
      win32: {
        x64: {
          suffix: "x64.exe",
          sha256: "0d2bb5c513173321682de09854782844e5437da2ec16ed13b2a36ac4ec431e0f",
        },
      },
    },
  },
};

const { values } = NodeUtil.parseArgs({
  options: {
    output: { type: "string" },
    platform: { type: "string", default: process.platform },
    arch: { type: "string", default: process.arch },
    target: { type: "string", default: "v2" },
    "cache-dir": { type: "string" },
    "github-env": { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    force: { type: "boolean", default: false },
  },
});

const platform = values.platform;
if (platform !== "darwin" && platform !== "win32") {
  // Bundled OpenBot currently supports macOS and Windows desktop builds; skip cleanly elsewhere.
  process.exit(0);
}
if (platform !== process.platform) {
  throw new Error(`Cannot stage ${platform} OpenBot runtime on host platform ${process.platform}.`);
}

const targetKey = values.target;
if (targetKey !== "v1" && targetKey !== "v2") {
  throw new Error(`Unsupported --target ${String(targetKey)}; expected "v2" or "v1".`);
}
const target = TARGETS[targetKey];

const arch = values.arch;
const platformArchives = target.baseArchive[platform];
const baseArchiveSpec = platformArchives[arch];
if (!baseArchiveSpec) {
  throw new Error(
    `Unsupported ${platform} --arch ${String(arch)}; expected one of ${Object.keys(platformArchives).join(", ")}.`,
  );
}

const repoRoot = NodeURL.fileURLToPath(new URL("../../..", import.meta.url));
const manifestPath = NodePath.join(repoRoot, target.manifestRelative);
const patchPath = NodePath.join(repoRoot, target.patchRelative);
const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8"));
const version = String(manifest.version ?? "").trim();
const upstreamCommit = String(manifest.upstreamCommit ?? "").trim();
const expectedPatchSha256 = String(manifest.patchSha256 ?? "").trim();
const expectedBaseArchiveSha256 = baseArchiveSpec.sha256;

if (
  !version ||
  !/^[a-f0-9]{40}$/.test(upstreamCommit) ||
  !/^[a-f0-9]{64}$/.test(expectedPatchSha256)
) {
  throw new Error(`Invalid OpenBot integration manifest at ${manifestPath}.`);
}

const outputDir = NodePath.resolve(
  values.output ??
    NodePath.join(repoRoot, ".tools", "openbot-runtime", `v${version}-${platform}-${arch}`),
);
const cacheDir = NodePath.resolve(
  values["cache-dir"] ?? NodePath.join(repoRoot, ".tools", "openbot-cache"),
);
const outputBundle = NodePath.join(outputDir, platform === "darwin" ? "OpenBot.app" : "OpenBot");
const outputManifest = NodePath.join(outputDir, "runtime-manifest.json");
// The GPL asks us to offer this source next to the app. Releases publish it as its own download.
const outputSources = NodePath.join(
  outputDir,
  `openbot-remote-desktop-sources-${platform === "darwin" ? "mac" : "windows"}.tar`,
);
const executableRelative =
  platform === "darwin" ? NodePath.join("Contents", "MacOS", "OpenBot") : "OpenBot.exe";
const asarRelative =
  platform === "darwin"
    ? NodePath.join("Contents", "Resources", "app.asar")
    : NodePath.join("resources", "app.asar");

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

const resolveAppBuilderRequire = () => {
  const desktopRequire = NodeModule.createRequire(
    NodePath.join(repoRoot, "apps/desktop/package.json"),
  );
  const builderRequire = NodeModule.createRequire(
    desktopRequire.resolve("electron-builder/package.json"),
  );
  return NodeModule.createRequire(builderRequire.resolve("app-builder-lib/package.json"));
};

const resolveAsar = () => resolveAppBuilderRequire()("@electron/asar");

const walkFiles = (root, relative = "") =>
  NodeFS.readdirSync(NodePath.join(root, relative), { withFileTypes: true })
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    .flatMap((entry) => {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return walkFiles(root, name);
      if (entry.isFile()) return [name];
      throw new Error(`Unexpected non-file entry in OpenBot payload: ${name}`);
    });

/**
 * Which files upstream ships outside app.asar, and which of those are executable. ASAR extraction
 * drops the executable bit of unpacked files, so modes must come from the shipped files.
 */
const readUnpackedLayout = (asarPath) => {
  const unpackedRoot = `${asarPath}.unpacked`;
  return new Map(
    walkFiles(unpackedRoot).map((name) => [
      name,
      NodeFS.statSync(NodePath.join(unpackedRoot, name)).mode & 0o111 ? 0o755 : 0o644,
    ]),
  );
};

/** Repack with upstream's own layout, leaving only the files upstream needs on disk outside it. */
const packAsar = async (payloadDir, asarPath, unpackedLayout) => {
  const files = walkFiles(payloadDir);
  const present = new Set(files);
  const missing = [...unpackedLayout.keys()].filter((name) => !present.has(name));
  if (missing.length > 0) {
    throw new Error(`Patched OpenBot is missing unpacked files: ${missing.slice(0, 5).join(", ")}`);
  }
  const directories = new Set();
  for (const name of files) {
    const parts = name.split("/").slice(0, -1);
    parts.forEach((_, index) => directories.add(parts.slice(0, index + 1).join("/")));
  }
  await resolveAsar().createPackageFromStreams(asarPath, [
    ...[...directories].map((path) => ({ type: "directory", path, unpacked: false })),
    ...files.map((path) => {
      const source = NodePath.join(payloadDir, path);
      const stat = NodeFS.statSync(source);
      return {
        type: "file",
        path,
        unpacked: unpackedLayout.has(path),
        stat: { size: stat.size, mode: unpackedLayout.get(path) ?? stat.mode },
        streamGenerator: () => NodeFS.createReadStream(source),
      };
    }),
  ]);
  const actual = readUnpackedLayout(asarPath);
  const changed = [...unpackedLayout].filter(
    ([name, mode]) => !actual.has(name) || (platform !== "win32" && actual.get(name) !== mode),
  );
  if (changed.length > 0 || actual.size !== unpackedLayout.size) {
    throw new Error("Repacked OpenBot does not match the upstream unpacked file layout.");
  }
};

const LICENSE_FILE = /^(licen[cs]e|notice|copying|copyright)/i;

/** Keep only packages the slim build loads from disk, and the license text of every other package. */
const slimPackages = (payloadDir) => {
  const root = NodePath.join(payloadDir, "node_modules");
  const names = NodeFS.readdirSync(root).flatMap((name) => {
    if (name.startsWith(".")) return [];
    return name.startsWith("@")
      ? NodeFS.readdirSync(NodePath.join(root, name)).map((child) => `${name}/${child}`)
      : [name];
  });
  const packagesByLicense = new Map();
  for (const name of names) {
    if (SHIPPED_PACKAGES.some((kept) => name === kept || name.startsWith(`${kept}/`))) continue;
    const directory = NodePath.join(root, name);
    const { version: packageVersion, license } = JSON.parse(
      NodeFS.readFileSync(NodePath.join(directory, "package.json"), "utf8"),
    );
    const files = NodeFS.readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
      .map((entry) => NodeFS.readFileSync(NodePath.join(directory, entry.name), "utf8").trim());
    const text = files.length > 0 ? files.join("\n\n") : `License: ${JSON.stringify(license)}`;
    packagesByLicense.set(text, [
      ...(packagesByLicense.get(text) ?? []),
      `${name}@${packageVersion}`,
    ]);
    NodeFS.rmSync(directory, { recursive: true });
  }
  // Each kept package must load without the ones just removed.
  for (const name of EXTERNAL_PACKAGES)
    run(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(name)})`], {
      cwd: payloadDir,
    });
  return [...packagesByLicense]
    .map(([text, packages]) => `${packages.join(", ")}\n\n${text}\n`)
    .join(`\n${"-".repeat(80)}\n\n`);
};

/** Drop resources that Sled already ships or that this computer cannot run. */
const slimResources = (resourcesDir, bundledLicenses) => {
  NodeFS.writeFileSync(
    NodePath.join(resourcesDir, "licenses", "bundled-packages.txt"),
    bundledLicenses,
  );
  // Sled ships the notices for the one Electron both apps use.
  NodeFS.rmSync(NodePath.join(resourcesDir, "licenses", "LICENSES.chromium.html"));
  if (platform === "darwin")
    NodeFS.rmSync(NodePath.join(resourcesDir, "LICENSES.chromium.html"), { force: true });

  const remoteDesktop = NodePath.join(resourcesDir, "remote-desktop-runtime");
  const sources = NodePath.join(remoteDesktop, "sources");
  // A relative name, because GNU tar on Windows reads the colon in C:\\ as a remote host.
  run("tar", ["-cf", NodePath.basename(outputSources), "sources", "licenses"], {
    cwd: remoteDesktop,
  });
  NodeFS.copyFileSync(
    NodePath.join(remoteDesktop, NodePath.basename(outputSources)),
    outputSources,
  );
  NodeFS.rmSync(NodePath.join(remoteDesktop, NodePath.basename(outputSources)));
  NodeFS.rmSync(sources, { recursive: true });
  NodeFS.mkdirSync(sources);
  NodeFS.writeFileSync(
    NodePath.join(sources, "README.txt"),
    [
      "The bundled Sunshine and Moonlight Web programs are licensed under the GPL-3.0.",
      `Their complete source is ${NodePath.basename(outputSources)}, a download on the same page as this app:`,
      "https://github.com/SamoyedLabs/sled-code/releases",
      "",
    ].join("\n"),
  );

  if (platform === "darwin") {
    const driver = NodePath.join(resourcesDir, "cua-driver", platform, arch, "cua-driver");
    if (run("/usr/bin/lipo", ["-archs", driver]).includes(" "))
      run("/usr/bin/lipo", [driver, "-thin", arch === "x64" ? "x86_64" : arch, "-output", driver]);
  }
};

const resolveResedit = () => {
  return resolveAppBuilderRequire()("resedit");
};

const bunVersion = (command) => {
  const probe = NodeChildProcess.spawnSync(command, ["--version"], { encoding: "utf8" });
  return probe.status === 0 ? probe.stdout.trim() : null;
};

const isSupportedBun = (found) => {
  const [major = 0, minor = 0] = found.split(".").map(Number);
  return major > MIN_BUN.major || (major === MIN_BUN.major && minor >= MIN_BUN.minor);
};

const resolveBunExecutable = () => {
  const homeBun = NodePath.join(
    NodeOS.homedir(),
    ".bun",
    "bin",
    platform === "win32" ? "bun.exe" : "bun",
  );
  const rejected = [];
  for (const command of ["bun", homeBun]) {
    const found = bunVersion(command);
    if (found === null) continue;
    if (isSupportedBun(found)) return command;
    rejected.push(`${command} is ${found}`);
  }
  throw new Error(
    `Bun ${MIN_BUN.major}.${MIN_BUN.minor} or newer is required to build the patched OpenBot runtime${
      rejected.length > 0 ? ` (${rejected.join(", ")}). Run "bun upgrade".` : "."
    }`,
  );
};

const resolve7zExecutable = () => {
  const probe = NodeChildProcess.spawnSync("7z", ["i"], { encoding: "utf8" });
  if (probe.status === 0) return "7z";
  for (const candidate of [
    "C:\\Program Files\\7-Zip\\7z.exe",
    "C:\\Program Files (x86)\\7-Zip\\7z.exe",
  ]) {
    if (NodeFS.existsSync(candidate)) return candidate;
  }
  throw new Error("7z (7-Zip) is required to extract the Windows OpenBot installer.");
};

const computeAsarHeaderSha256 = (asarPath) => {
  const raw = NodeFS.readFileSync(asarPath);
  const headerSize = raw.readUInt32LE(12);
  if (headerSize <= 0 || headerSize > raw.length - 16) {
    throw new Error(`Invalid ASAR header size in ${asarPath}`);
  }
  return sha256Buffer(raw.subarray(16, 16 + headerSize));
};

const readWinAsarIntegrity = (exePath) => {
  const { NtExecutable, NtExecutableResource } = resolveResedit();
  const executable = NtExecutable.from(NodeFS.readFileSync(exePath), { ignoreCert: true });
  const resource = NtExecutableResource.from(executable);
  const entry = resource.entries.find(
    (item) => item.type === "INTEGRITY" && item.id === "ELECTRONASAR",
  );
  if (!entry) return null;
  const parsed = JSON.parse(Buffer.from(entry.bin).toString("utf8"));
  if (!Array.isArray(parsed)) return null;
  const record = parsed.find(
    (item) =>
      item &&
      typeof item === "object" &&
      item.file === "resources\\app.asar" &&
      item.alg === "SHA256",
  );
  return typeof record?.value === "string" ? record.value : null;
};

const updateWinAsarIntegrity = (exePath, asarHeaderSha256) => {
  const { NtExecutable, NtExecutableResource, Resource } = resolveResedit();
  const executable = NtExecutable.from(NodeFS.readFileSync(exePath), { ignoreCert: true });
  const resource = NtExecutableResource.from(executable);
  const existing = resource.entries.find(
    (item) => item.type === "INTEGRITY" && item.id === "ELECTRONASAR",
  );
  let lang = existing?.lang;
  let codepage = existing?.codepage;
  if (lang === undefined || codepage === undefined) {
    const versionInfo = Resource.VersionInfo.fromEntries(resource.entries);
    const languages = versionInfo[0]?.getAllLanguagesForStringValues() ?? [];
    lang = languages[0]?.lang ?? 1033;
    codepage = languages[0]?.codepage ?? 1200;
  }
  resource.entries = resource.entries.filter(
    (item) => !(item.type === "INTEGRITY" && item.id === "ELECTRONASAR"),
  );
  const integrityList = [{ file: "resources\\app.asar", alg: "SHA256", value: asarHeaderSha256 }];
  resource.entries.push({
    type: "INTEGRITY",
    id: "ELECTRONASAR",
    bin: Buffer.from(JSON.stringify(integrityList), "utf8"),
    lang,
    codepage,
  });
  resource.outputResource(executable);
  NodeFS.writeFileSync(exePath, Buffer.from(executable.generate()));
};

const verifyStagedBundle = () => {
  if (!NodeFS.existsSync(outputBundle) || !NodeFS.existsSync(outputManifest)) return null;
  try {
    const saved = JSON.parse(NodeFS.readFileSync(outputManifest, "utf8"));
    if (
      saved.version !== version ||
      (saved.platform ?? "darwin") !== platform ||
      saved.arch !== arch ||
      saved.upstreamCommit !== upstreamCommit ||
      saved.patchSha256 !== expectedPatchSha256 ||
      saved.baseArchiveSha256 !== expectedBaseArchiveSha256 ||
      saved.backgroundApp !== true ||
      saved.layout !== RUNTIME_LAYOUT ||
      typeof saved.asarSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(saved.asarSha256)
    ) {
      return null;
    }
    const asarPath = NodePath.join(outputBundle, asarRelative);
    const execPath = NodePath.join(outputBundle, executableRelative);
    if (
      !NodeFS.existsSync(asarPath) ||
      !NodeFS.existsSync(execPath) ||
      (target.slim && !NodeFS.existsSync(outputSources))
    ) {
      return null;
    }
    const actualAsarSha256 = sha256File(asarPath);
    if (actualAsarSha256 !== saved.asarSha256) return null;
    const actualHeaderSha256 = computeAsarHeaderSha256(asarPath);
    if (platform === "darwin") {
      const plistPath = NodePath.join(outputBundle, "Contents", "Info.plist");
      if (!NodeFS.existsSync(plistPath)) return null;
      const plistHeaderHash = run("/usr/libexec/PlistBuddy", [
        "-c",
        "Print :ElectronAsarIntegrity:Resources/app.asar:hash",
        plistPath,
      ]);
      if (plistHeaderHash !== actualHeaderSha256) return null;
      const lsuiElement = run("/usr/libexec/PlistBuddy", ["-c", "Print :LSUIElement", plistPath]);
      if (lsuiElement !== "true" && lsuiElement !== "1") return null;
      run("/usr/bin/codesign", ["--verify", "--deep", "--strict", outputBundle]);
    } else {
      const exeHeaderHash = readWinAsarIntegrity(execPath);
      if (exeHeaderHash !== actualHeaderSha256) return null;
    }
    return saved;
  } catch {
    return null;
  }
};

const emitResult = (saved) => {
  const payload = {
    bundlePath: outputBundle,
    executablePath: NodePath.join(outputBundle, executableRelative),
    manifestPath: outputManifest,
    sourcesPath: target.slim ? outputSources : null,
    version: saved.version,
    platform: saved.platform ?? platform,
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
      `T3CODE_DESKTOP_OPENBOT_BUNDLE=${payload.bundlePath}\nT3CODE_DESKTOP_OPENBOT_ASAR_SHA256=${payload.asarSha256}\n${
        payload.sourcesPath ? `SLED_OPENBOT_SOURCES=${payload.sourcesPath}\n` : ""
      }`,
    );
  }
  if (values.json) {
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } else {
    log(
      `Ready: ${payload.bundlePath} (v${payload.version} ${payload.platform}-${payload.arch}, asarSha256=${payload.asarSha256})`,
    );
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
    log(`Reusing verified cached OpenBot v${version} (${platform}-${arch}).`);
    emitResult(cached);
    process.exit(0);
  }
}

const bun = resolveBunExecutable();
NodeFS.mkdirSync(outputDir, { recursive: true });
const sevenZip = platform === "win32" ? resolve7zExecutable() : null;
NodeFS.mkdirSync(cacheDir, { recursive: true });

const archiveName = `OpenBot-${version}-${baseArchiveSpec.suffix}`;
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

// Expand Windows 8.3 names (hosted runners use C:\Users\RUNNER~1); Vite resolves inputs to long
// paths and rejects HTML entries that then appear to be outside the project root.
const workspace = NodeFS.mkdtempSync(
  NodePath.join(NodeFS.realpathSync.native(NodeOS.tmpdir()), `sled-stage-openbot-${version}-`),
);
try {
  const sourceDir = NodePath.join(workspace, "source");
  NodeFS.mkdirSync(sourceDir, { recursive: true });
  const fetchRef = target.tagFallback ?? upstreamCommit;
  log(`Fetching ${UPSTREAM_REPO} @ ${fetchRef}...`);
  run("git", ["init", "-q"], { cwd: sourceDir });
  // Ensure LF line endings on Windows so baseFiles/patchedFiles hashes match across OSes.
  run("git", ["config", "core.autocrlf", "false"], { cwd: sourceDir });
  run("git", ["config", "core.eol", "lf"], { cwd: sourceDir });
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

  // Past this limit the engine answers no compatibility read, so bot chats and settings never load.
  if (target.slim)
    run(
      bun,
      [
        "-e",
        `import { TEAM_CURRENT_CAPABILITIES as all } from "./packages/contracts/src/team-protocol/current.ts";
import { teamProtocolCapabilityLimit } from "./packages/contracts/src/team-protocol/capability-limits.ts";
const limit = teamProtocolCapabilityLimit(9);
if (all.length > limit) throw new Error(\`OpenBot has \${all.length} capabilities, over its limit of \${limit}. Raise it in capability-limits.ts.\`);`,
      ],
      { cwd: sourceDir, env: buildEnv },
    );

  log("Building patched OpenBot out/ with electron-vite...");
  const electronVite = ["node_modules/electron-vite/bin/electron-vite.js", "build"];
  if (target.slim) {
    for (const name of ["openbot-slim.config.mjs", "openbot-slim-packages.mjs"])
      NodeFS.copyFileSync(
        NodeURL.fileURLToPath(new URL(name, import.meta.url)),
        NodePath.join(sourceDir, name),
      );
    electronVite.push("--config", "openbot-slim.config.mjs");
  }
  run(target.slim ? process.execPath : bun, electronVite, {
    cwd: sourceDir,
    env: buildEnv,
    timeout: 900_000,
  });

  const builtOut = NodePath.join(sourceDir, "out");
  for (const requiredRel of [
    target.entry,
    ...(targetKey === "v2" ? ["main/index.js"] : []),
    "preload/index.cjs",
    ...(target.slim
      ? ["renderer/helper.html", "renderer/team-webrtc.html"]
      : ["renderer/index.html"]),
  ]) {
    if (!NodeFS.existsSync(NodePath.join(builtOut, requiredRel))) {
      throw new Error(`Expected built output file missing: out/${requiredRel}`);
    }
  }

  log(`Repacking OpenBot from verified ${archiveName}...`);
  const baseDir = NodePath.join(workspace, "base");
  let appDir;
  if (platform === "darwin") {
    run("/usr/bin/ditto", ["-x", "-k", cachedArchive, baseDir]);
    appDir = NodePath.join(baseDir, "OpenBot.app");
  } else {
    const nsisDir = NodePath.join(workspace, "nsis");
    run(sevenZip, ["x", "-y", `-o${nsisDir}`, cachedArchive]);
    const innerArchive = NodePath.join(nsisDir, "$PLUGINSDIR", "app-64.7z");
    if (!NodeFS.existsSync(innerArchive)) {
      throw new Error(`Expected NSIS payload archive missing: ${innerArchive}`);
    }
    appDir = NodePath.join(baseDir, "OpenBot");
    run(sevenZip, ["x", "-y", `-o${appDir}`, innerArchive]);
  }

  const appAsar = NodePath.join(appDir, asarRelative);
  const payloadDir = NodePath.join(workspace, "payload");

  let unpackedLayout = readUnpackedLayout(appAsar);
  resolveAsar().extractAll(appAsar, payloadDir);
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

  if (target.slim) {
    slimResources(NodePath.dirname(appAsar), slimPackages(payloadDir));
    unpackedLayout = new Map(
      [...unpackedLayout].filter(
        ([name]) =>
          !name.startsWith("node_modules/") || NodeFS.existsSync(NodePath.join(payloadDir, name)),
      ),
    );
  }

  NodeFS.rmSync(appAsar, { force: true });
  NodeFS.rmSync(`${appAsar}.unpacked`, { recursive: true, force: true });
  await packAsar(payloadDir, appAsar, unpackedLayout);

  const asarSha256 = sha256File(appAsar);
  const asarHeaderSha256 = computeAsarHeaderSha256(appAsar);

  if (platform === "darwin") {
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
  } else {
    const exePath = NodePath.join(appDir, executableRelative);
    if (!NodeFS.existsSync(exePath)) {
      throw new Error(`Expected Windows OpenBot executable missing: ${exePath}`);
    }
    updateWinAsarIntegrity(exePath, asarHeaderSha256);
    const verifiedHash = readWinAsarIntegrity(exePath);
    if (verifiedHash !== asarHeaderSha256) {
      throw new Error("Failed to update ELECTRONASAR integrity resource in OpenBot.exe.");
    }
    // Remove upstream auto-updater config so Sled owns runtime updates.
    NodeFS.rmSync(NodePath.join(appDir, "resources", "app-update.yml"), { force: true });
  }

  const stagedTemp = NodePath.join(
    outputDir,
    `.${NodePath.basename(outputBundle)}.${process.pid}.tmp`,
  );
  NodeFS.rmSync(stagedTemp, { recursive: true, force: true });
  if (platform === "darwin") {
    run("/usr/bin/ditto", [appDir, stagedTemp]);
  } else {
    NodeFS.cpSync(appDir, stagedTemp, { recursive: true });
  }
  NodeFS.rmSync(outputBundle, { recursive: true, force: true });
  NodeFS.renameSync(stagedTemp, outputBundle);

  const savedManifest = {
    version,
    platform,
    arch,
    upstreamCommit,
    patchSha256: expectedPatchSha256,
    baseArchiveSha256: expectedBaseArchiveSha256,
    asarSha256,
    asarHeaderSha256,
    backgroundApp: true,
    layout: RUNTIME_LAYOUT,
  };
  const tmpManifest = `${outputManifest}.${process.pid}.tmp`;
  NodeFS.writeFileSync(tmpManifest, JSON.stringify(savedManifest, null, 2) + "\n", { mode: 0o644 });
  NodeFS.renameSync(tmpManifest, outputManifest);

  const verified = verifyStagedBundle();
  if (!verified) {
    throw new Error("Staged OpenBot bundle failed post-staging verification.");
  }
  emitResult(verified);
} finally {
  NodeFS.rmSync(workspace, { recursive: true, force: true });
}
