// oxlint-disable effecttsgo/node-builtin-import -- a build step script, not app code.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const root = NodePath.resolve(import.meta.dirname, "..");

/**
 * Bundles the JavaScript exactly as the project's "Bundle JavaScript" phase does in a Release
 * build: `app/main.hbc`, and under `derived/` the framework compiled to C and the image assets.
 */
export function withReleaseBundle<A>(use: (output: string) => A): A {
  const output = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "nitro-release-bundle-"));
  try {
    NodeChildProcess.execFileSync(
      NodePath.join(root, "node_modules/.bin/nitro-ui"),
      ["bundle", "--root", root, "--xcode"],
      {
        // Xcode's own working directory. Paths relative to it reach the framework's chunk hash, and
        // bytecode runs only on the framework it was bundled with.
        cwd: NodePath.join(root, "ios"),
        env: {
          ...process.env,
          CONFIGURATION: "Release",
          TARGET_BUILD_DIR: output,
          UNLOCALIZED_RESOURCES_FOLDER_PATH: "app",
          DERIVED_FILE_DIR: NodePath.join(output, "derived"),
        },
        stdio: ["ignore", process.stderr, "inherit"],
      },
    );
    return use(output);
  } finally {
    NodeFS.rmSync(output, { recursive: true, force: true });
  }
}
