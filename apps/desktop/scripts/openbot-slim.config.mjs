/* Copied into the patched OpenBot source by stage-openbot.mjs, next to electron.vite.config.ts. */
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import config from "./electron.vite.config";
import { ABSENT_PACKAGES, EXTERNAL_PACKAGES } from "./openbot-slim-packages.mjs";

// Bun reports packages it replaces, such as undici, as builtins. Electron's Node does not have them.
if (process.versions.bun) throw new Error("Build the slim OpenBot runtime with Node, not Bun.");

const NODE_BUILTINS = new Set(NodeModule.builtinModules);
const externalPackages = [...EXTERNAL_PACKAGES, ...ABSENT_PACKAGES];
const isExternal = (id) =>
  id === "electron" ||
  id.startsWith("node:") ||
  NODE_BUILTINS.has(id) ||
  externalPackages.some((name) => id === name || id.startsWith(`${name}/`));

/** The root of each package in these modules that also holds a file it must load from disk. */
const packagesWithBinaries = (moduleIds) => {
  const roots = new Set(
    moduleIds.flatMap((id) =>
      [/^.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+/.exec(id)?.[0]].filter(Boolean),
    ),
  );
  return [...roots].filter((root) =>
    NodeFS.readdirSync(root, { recursive: true }).some((name) => /\.(node|wasm)$/.test(name)),
  );
};

const { main, renderer } = config;

// Bundle OpenBot's dependencies into its main process, so only native ones ship as packages.
main.plugins = [
  ...main.plugins.filter((plugin) => plugin.name !== "vite:externalize-deps"),
  {
    name: "sled-check-packages",
    generateBundle(_options, bundle) {
      const files = new Set(Object.keys(bundle));
      const unknown = Object.values(bundle)
        .flatMap((chunk) => [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])])
        .filter((id) => !files.has(id) && !isExternal(id));
      if (unknown.length > 0)
        this.error(`OpenBot would import packages Sled does not ship: ${[...new Set(unknown)]}`);
      const bundled = packagesWithBinaries(
        Object.values(bundle).flatMap((chunk) => chunk.moduleIds ?? []),
      );
      if (bundled.length > 0)
        this.error(`These packages load files by path, so ship them instead: ${bundled}`);
    },
  },
];
main.build.externalizeDeps = false;
main.build.minify = true;
main.build.rollupOptions.external = [
  "electron",
  /^node:/,
  ...NODE_BUILTINS,
  ...externalPackages.map((name) => new RegExp(`^${name}(/|$)`)),
];
main.build.rollupOptions.output = { ...main.build.rollupOptions.output, keepNames: true };

// Sled replaces OpenBot's own window. The managed engine opens only these pages: `helper` for the
// computer-use overlays and `teamWebrtc` for its hidden media connection.
const { helper, teamWebrtc } = renderer.build.rollupOptions.input;
renderer.build.rollupOptions.input = { helper, teamWebrtc };

// The main window alone feeds these helper surfaces, so the managed engine never shows them.
const UNUSED_SURFACES = {
  AgentDockSurface: "AgentDockSurface",
  BrowserDockSurface: "BrowserDockSurface",
  DynamicIslandSurface: "DynamicIslandSurface",
  ScreenAskSurface: "ScreenAskSurface",
  "chat-chart": "ChatChartProvider",
};
const STUB_PREFIX = "\0sled-unused-surface:";
renderer.plugins.unshift({
  name: "sled-unused-surfaces",
  enforce: "pre",
  resolveId(source, importer) {
    const name = source.slice(source.lastIndexOf("/") + 1);
    return importer?.replaceAll("\\", "/").endsWith("/src/renderer/src/helper.tsx") &&
      Object.hasOwn(UNUSED_SURFACES, name)
      ? STUB_PREFIX + name
      : null;
  },
  load(id) {
    return id.startsWith(STUB_PREFIX)
      ? `export const ${UNUSED_SURFACES[id.slice(STUB_PREFIX.length)]} = () => null;`
      : null;
  },
});

export default config;
