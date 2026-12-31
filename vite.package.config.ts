import "vite-plus/test/config";
import * as NodeOS from "node:os";
import { defineConfig } from "vite-plus";
import * as NodeURL from "node:url";
import { cachedTestInclude } from "./scripts/lib/cached-tests.ts";
import { testWorkerLimit } from "./packages/shared/src/testing/workerLimit.ts";

const fromRoot = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));
// oxlint-disable-next-line t3code/no-global-process-runtime -- Build config has no Effect runtime.
const isDarwin = NodeOS.platform() === "darwin";

// The whole vite.config.ts of every package without test settings of its own, and the base of the
// root config. `vp run` loads it once per package, so keep lint, format and other slow imports out.
export default defineConfig({
  run: {
    tasks: {
      test: {
        command: "vp test run",
        // vite-plus 1.12's macOS fspy preload swaps /bin/sh and /bin/bash for osh, which breaks
        // `sh -s`, `BASH_ENV`, and relative-cwd spawns in shell-exercising tests.
        cache: isDarwin
          ? false
          : {
              // Vitest reads and rewrites these caches while running otherwise unchanged tests.
              input: [
                { auto: true },
                "!**/node_modules/.vite/**",
                "!**/node_modules/.vitest-cache/**",
              ],
              output: [],
              untrackedEnv: ["GITHUB_ACTIONS", "GITHUB_STEP_SUMMARY"],
            },
      },
    },
  },
  resolve: { alias: { "~": fromRoot("./apps/web/src") } },
  test: {
    ...testWorkerLimit(),
    environment: "node",
    // Fixture subprocesses must not inherit the outer task runner’s cache policy.
    env: { VP_REMOTE_CACHE: "off", VP_REMOTE_CACHE_URL: "", T3_CACHED_TEST_INCLUDE: "" },
    include: (await cachedTestInclude()) ?? ["**/*.{test,spec,story}.?(c|m)[jt]s?(x)"],
    exclude: [
      "**/.repos/**",
      "**/.t3/**",
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-electron/**",
      "**/.{idea,git,cache,output,temp}/**",
    ],
    hookTimeout: 60_000,
    testTimeout: 60_000,
    allowOnly: !process.env.CI,
    // Flaky tests are fixed, not retried.
    retry: 0,
    fakeTimers: {
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "setImmediate",
        "clearImmediate",
        "Date",
        "performance",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
      ],
    },
    setupFiles: [
      fromRoot("./packages/shared/src/testing/longTempDir.ts"),
      fromRoot("./packages/shared/src/testing/providerEnv.ts"),
      fromRoot("./packages/shared/src/testing/gitEnv.ts"),
      fromRoot("./packages/shared/src/testing/i18n.ts"),
    ],
  },
});
