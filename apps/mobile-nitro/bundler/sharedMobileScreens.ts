/// <reference types="node" />
// oxlint-disable effecttsgo/node-builtin-import -- a bundler plugin, not app code.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

interface ResolveContext {
  resolve(
    source: string,
    importer?: string,
    options?: { readonly skipSelf?: boolean },
  ): Promise<{ readonly id: string } | null>;
}

/** How Nitro code names an apps/mobile module: `mobile:features/bots/BotOutboxSync`. */
const PREFIX = "mobile:";
const EXTENSIONS = [".ios.tsx", ".ios.ts", ".tsx", ".ts"];
const NATIVE_PACKAGE =
  /^(?:react-native|expo|uniwind|@clerk|@expo|@legendapp|@react-native|@react-navigation)(?:[-/]|$)/;

function firstFile(path: string): string | null {
  if (/\.[a-z]+$/.test(path) && NodeFS.existsSync(path) && NodeFS.statSync(path).isFile())
    return path;
  for (const extension of EXTENSIONS)
    if (NodeFS.existsSync(path + extension)) return path + extension;
  for (const extension of EXTENSIONS) {
    const index = NodePath.join(path, `index${extension}`);
    if (NodeFS.existsSync(index)) return index;
  }
  return null;
}

/**
 * Runs apps/mobile's own screens in this app. An apps/mobile file's imports resolve to, in order:
 * the file at the same path under `src/shared-screens/app` (this app's version of a module), a
 * package stand-in under `src/shared-screens/host`, apps/mobile's own file, or this app's package. A
 * package that needs React Native and has no stand-in fails the build here instead of at runtime.
 */
export default function sharedMobileScreens(context: { readonly root: string }) {
  const mobile = NodePath.resolve(context.root, "../mobile/src");
  const overlays = NodePath.join(context.root, "src/shared-screens/app");
  const host = NodePath.join(context.root, "src/shared-screens/host");
  const entry = NodePath.join(context.root, "src/index.tsx");
  const globals = NodePath.join(context.root, "src/platform/globals.ts");

  const loadMobileModule = (path: string): string | null => {
    const target = NodePath.relative(mobile, path);
    const insideMobile = !target.startsWith("..") && !NodePath.isAbsolute(target);
    return (insideMobile ? firstFile(NodePath.join(overlays, target)) : null) ?? firstFile(path);
  };

  return {
    name: "t3-shared-mobile-screens",
    async resolveId(
      this: ResolveContext,
      source: string,
      importer: string | undefined,
    ): Promise<{ readonly id: string } | string | null> {
      if (source.startsWith(PREFIX)) {
        const path = NodePath.join(mobile, source.slice(PREFIX.length));
        // An overlay reaches the original it wraps through the same name.
        const fromOverlay =
          importer !== undefined &&
          importer.startsWith(overlays) &&
          firstFile(NodePath.join(overlays, source.slice(PREFIX.length))) === importer;
        const found = fromOverlay ? firstFile(path) : loadMobileModule(path);
        if (found === null) throw new Error(`apps/mobile has no module ${source}`);
        return found;
      }
      if (importer === undefined || !importer.startsWith(`${mobile}/`)) return null;
      if (source.startsWith("."))
        return loadMobileModule(NodePath.resolve(NodePath.dirname(importer), source));
      const standIn = firstFile(NodePath.join(host, source));
      if (standIn !== null) return standIn;
      if (NATIVE_PACKAGE.test(source)) {
        throw new Error(
          `${NodePath.relative(mobile, importer)} imports ${source}, which has no stand-in in src/shared-screens/host`,
        );
      }
      // One copy of each package, whichever app imports it: contexts and registries depend on it.
      return this.resolve(source, entry, { skipSelf: true });
    },
    /** In the unwrapped dev bundle the global `fetch` is effect/http's; see `platformFetch`. */
    transform(code: string, id: string): { readonly code: string; readonly map: null } | null {
      if (!id.startsWith(`${mobile}/`) || !/\.[cm]?[jt]sx?$/.test(id)) return null;
      if (!/(?<![.\w])fetch\(/.test(code)) return null;
      if (/^import .*\bfetch\b/m.test(code)) return null;
      const name = JSON.stringify(globals);
      return { code: `import { platformFetch as fetch } from ${name}; ${code}`, map: null };
    },
  };
}
