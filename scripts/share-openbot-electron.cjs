const NodeChildProcess = require("node:child_process");
const NodeFS = require("node:fs");
const NodePath = require("node:path");

const FRAMEWORK = "Electron Framework";
const HELPERS = ["", " (GPU)", " (Plugin)", " (Renderer)"];
const ENGINE = "Contents/Resources/openbot/OpenBot.app";

const run = (command, args) => NodeChildProcess.execFileSync(command, args, { stdio: "pipe" });

const plistValue = (plist, key) =>
  NodeChildProcess.execFileSync("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", plist], {
    encoding: "utf8",
  }).trim();

/**
 * Run the bundled OpenBot.app on Sled's Electron framework. OpenBot.app must keep its own bundle ID,
 * helpers and resources: see "Shared Electron" in docs/operations/openbot.md.
 */
module.exports = function shareOpenbotElectron(app, { arch }) {
  const name = NodePath.basename(app, ".app");
  const engine = NodePath.join(app, ENGINE);
  if (!NodeFS.existsSync(engine)) return false;
  const ownFrameworks = NodePath.join(app, "Contents/Frameworks");
  const frameworks = NodePath.join(engine, "Contents/Frameworks");
  const ownFramework = NodePath.join(ownFrameworks, `${FRAMEWORK}.framework`);
  const framework = NodePath.join(frameworks, `${FRAMEWORK}.framework`);
  const version = NodePath.join(framework, "Versions/A");

  const useStub = (source, target, rpath, sharedRpath) => {
    NodeFS.copyFileSync(source, target);
    run("/usr/bin/install_name_tool", ["-rpath", rpath, sharedRpath, target]);
    run("/usr/bin/codesign", ["--force", "--sign", "-", target]);
  };

  for (const entry of NodeFS.readdirSync(frameworks))
    if (entry.endsWith(".framework"))
      NodeFS.rmSync(NodePath.join(frameworks, entry), { recursive: true });

  NodeFS.mkdirSync(version, { recursive: true });
  for (const entry of ["Helpers", "Libraries", "Resources"])
    NodeFS.cpSync(NodePath.join(ownFramework, "Versions/A", entry), NodePath.join(version, entry), {
      recursive: true,
      verbatimSymlinks: true,
    });
  // macOS only accepts a framework that has a binary. Nothing loads this one.
  run("/usr/bin/xcrun", [
    "clang",
    "-dynamiclib",
    "-arch",
    arch === "x64" ? "x86_64" : arch,
    `-mmacosx-version-min=${plistValue(NodePath.join(app, "Contents/Info.plist"), "LSMinimumSystemVersion")}`,
    "-install_name",
    `@rpath/${FRAMEWORK}.framework/${FRAMEWORK}`,
    "-x",
    "c",
    "/dev/null",
    "-o",
    NodePath.join(version, FRAMEWORK),
  ]);
  NodeFS.symlinkSync("A", NodePath.join(framework, "Versions/Current"));
  for (const entry of ["Helpers", "Libraries", "Resources", FRAMEWORK])
    NodeFS.symlinkSync(`Versions/Current/${entry}`, NodePath.join(framework, entry));

  for (const suffix of HELPERS) {
    const helper = `OpenBot Helper${suffix}`;
    const ownHelper = `${name} Helper${suffix}`;
    useStub(
      NodePath.join(ownFrameworks, `${ownHelper}.app/Contents/MacOS/${ownHelper}`),
      NodePath.join(frameworks, `${helper}.app/Contents/MacOS/${helper}`),
      "@executable_path/../../..",
      `@executable_path/${"../".repeat(8)}Frameworks`,
    );
  }
  useStub(
    NodePath.join(app, "Contents/MacOS", name),
    NodePath.join(engine, "Contents/MacOS/OpenBot"),
    "@executable_path/../Frameworks",
    `@executable_path/${"../".repeat(5)}Frameworks`,
  );

  // Release signing replaces these signatures. Local builds keep them.
  run("/usr/bin/codesign", ["--force", "--sign", "-", framework]);
  for (const suffix of HELPERS)
    run("/usr/bin/codesign", [
      "--force",
      "--sign",
      "-",
      NodePath.join(frameworks, `OpenBot Helper${suffix}.app`),
    ]);
  run("/usr/bin/codesign", ["--force", "--sign", "-", engine]);
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", engine]);
  return true;
};
