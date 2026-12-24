const NodeChildProcess = require("node:child_process");
const NodeCrypto = require("node:crypto");
const NodeFS = require("node:fs");
const NodeModule = require("node:module");
const NodePath = require("node:path");

const ARCHIVE_NAME = "OpenBot.zip";
const EXECUTABLE = "OpenBot/OpenBot.exe";
// Fixed timestamps keep unchanged members byte-identical, so differential updates can reuse them.
const TIMESTAMP = new Date("2000-01-01T00:00:00Z");

const sha256 = (file) => {
  const hash = NodeCrypto.createHash("sha256");
  const descriptor = NodeFS.openSync(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
    for (let read; (read = NodeFS.readSync(descriptor, buffer, 0, buffer.length, null)) > 0;)
      hash.update(buffer.subarray(0, read));
  } finally {
    NodeFS.closeSync(descriptor);
  }
  return hash.digest("hex");
};

const resolve7za = () => {
  const desktop = NodeModule.createRequire(
    NodePath.resolve(__dirname, "../apps/desktop/package.json"),
  );
  const builder = NodeModule.createRequire(desktop.resolve("electron-builder/package.json"));
  const library = NodeModule.createRequire(builder.resolve("app-builder-lib/package.json"));
  return library("./out/toolsets/7zip.js").getPath7za();
};

const resetTimestamps = (path) => {
  if (NodeFS.statSync(path).isDirectory())
    for (const name of NodeFS.readdirSync(path)) resetTimestamps(NodePath.join(path, name));
  NodeFS.utimesSync(path, TIMESTAMP, TIMESTAMP);
};

/**
 * Replace the signed, loose Windows runtime with one archive. NSIS is slow with thousands of files;
 * the server unpacks this archive the first time hosting starts.
 */
module.exports = async function archiveBundledOpenbot(directory, resolveArchiver = resolve7za) {
  const runtime = NodePath.join(directory, "OpenBot");
  if (!NodeFS.existsSync(runtime)) return false;
  if (!NodeFS.existsSync(NodePath.join(directory, EXECUTABLE)))
    throw new Error("Bundled OpenBot is missing its executable");
  const manifestPath = NodePath.join(directory, "runtime-manifest.json");
  const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8"));
  const archive = NodePath.join(directory, ARCHIVE_NAME);
  NodeFS.rmSync(archive, { force: true });
  resetTimestamps(runtime);
  const result = NodeChildProcess.spawnSync(
    await resolveArchiver(),
    ["a", "-tzip", "-mm=Deflate", "-mx=3", "-mtc=off", "-bd", "-y", ARCHIVE_NAME, "OpenBot"],
    { cwd: directory, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`Could not archive bundled OpenBot: ${result.stderr || result.stdout}`);
  NodeFS.writeFileSync(
    manifestPath,
    JSON.stringify({
      ...manifest,
      archive: {
        name: ARCHIVE_NAME,
        size: NodeFS.statSync(archive).size,
        sha256: sha256(archive),
        executable: EXECUTABLE,
      },
    }) + "\n",
  );
  NodeFS.rmSync(runtime, { recursive: true });
  return true;
};
