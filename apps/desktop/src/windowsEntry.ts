// oxlint-disable effecttsgo/node-builtin-import -- Runs before Electron is ready, ahead of any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { OPENBOT_ENGINE_ARGUMENT } from "@t3tools/shared/openbotEngine";
import * as Electron from "electron";

// Electron calls these undocumented setters itself for the app it starts.
const app = Electron.app as Electron.App & {
  setAppPath(path: string): void;
  setVersion(version: string): void;
};

/** Run the bundled OpenBot in this process, as if Electron had started it from its own folder. */
async function startOpenbotEngine() {
  const resources = NodePath.join(process.resourcesPath, "openbot");
  const archive = NodePath.join(resources, "app.asar");
  const metadata: { name: string; version: string; main: string } = JSON.parse(
    NodeFS.readFileSync(NodePath.join(archive, "package.json"), "utf8"),
  );
  Object.defineProperty(process, "resourcesPath", { value: resources });
  app.setAppPath(archive);
  app.setName(metadata.name);
  app.setVersion(metadata.version);
  await import(NodeURL.pathToFileURL(NodePath.join(archive, metadata.main)).href);
}

// Electron holds back `ready` for an ES module entry only. OpenBot needs that: it awaits before it
// registers its protocols.
if (process.argv.includes(OPENBOT_ENGINE_ARGUMENT)) await startOpenbotEngine();
else NodeModule.createRequire(import.meta.url)("./boot.cjs");
