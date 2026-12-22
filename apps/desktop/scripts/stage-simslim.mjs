import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

// oxlint-disable-next-line t3code/no-global-process-runtime -- Build script has no Effect runtime.
const hostPlatform = process.platform;
// oxlint-disable-next-line t3code/no-global-process-runtime -- Build script has no Effect runtime.
const hostArch = process.arch;

const { values } = NodeUtil.parseArgs({
  options: {
    output: { type: "string" },
    arch: { type: "string", default: hostArch },
  },
});

const required = values.output !== undefined;
const repoRoot = NodeURL.fileURLToPath(new URL("../../..", import.meta.url));
const versions = JSON.parse(
  NodeFS.readFileSync(
    NodePath.join(repoRoot, "apps/server/src/device/deviceToolVersions.json"),
    "utf8",
  ),
);
const checksums = JSON.parse(
  NodeFS.readFileSync(
    NodePath.join(repoRoot, "apps/server/src/device/simslimChecksums.json"),
    "utf8",
  ),
);

const version = versions.simslim;
const expectedSha256 = checksums[version];
if (!version || !expectedSha256) {
  throw new Error(`Missing SimSlim version or checksum for ${String(version)}.`);
}

if (hostPlatform !== "darwin" || values.arch === "x64") {
  // SimSlim ships a macOS Apple Silicon binary only; skip cleanly on other targets.
  process.exit(0);
}

const output =
  values.output ?? NodePath.join(repoRoot, "apps/desktop/prod-resources/simslim", "simslim");

const matchesVersion = (binaryPath) => {
  if (!NodeFS.existsSync(binaryPath)) return false;
  try {
    const stdout = NodeChildProcess.execFileSync(binaryPath, ["--version"], {
      encoding: "utf8",
      timeout: 15_000,
    });
    return stdout.trim() === `simslim ${version}`;
  } catch {
    return false;
  }
};

if (matchesVersion(output)) {
  process.exit(0);
}

const url = `https://github.com/MobAI-App/simslim/releases/download/v${version}/simslim-v${version}-macos-arm64.tar.gz`;

try {
  const staging = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-stage-simslim-"));
  try {
    const archive = NodePath.join(staging, "simslim.tar.gz");
    NodeChildProcess.execFileSync(
      "curl",
      ["-fsSL", "--retry", "2", "--max-time", "60", "-o", archive, url],
      { stdio: "inherit" },
    );
    const bytes = NodeFS.readFileSync(archive);
    const actualSha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
    if (actualSha256 !== expectedSha256) {
      throw new Error(
        `SimSlim SHA-256 mismatch for v${version}: expected ${expectedSha256}, got ${actualSha256}`,
      );
    }
    NodeChildProcess.execFileSync("tar", ["-xzf", archive, "-C", staging], { stdio: "inherit" });
    const extracted = NodePath.join(staging, "simslim");
    NodeFS.chmodSync(extracted, 0o755);
    if (!matchesVersion(extracted)) {
      throw new Error(`Extracted SimSlim binary did not report version simslim ${version}.`);
    }
    NodeFS.mkdirSync(NodePath.dirname(output), { recursive: true });
    const temporary = `${output}.${process.pid}.tmp`;
    NodeFS.copyFileSync(extracted, temporary);
    NodeFS.chmodSync(temporary, 0o755);
    NodeFS.renameSync(temporary, output);
  } finally {
    NodeFS.rmSync(staging, { recursive: true, force: true });
  }
} catch (cause) {
  if (required) throw cause;
  console.warn(
    `Skipping local SimSlim staging (${cause instanceof Error ? cause.message : String(cause)}).`,
  );
}
