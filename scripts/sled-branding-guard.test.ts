import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { resolveLinuxDesktopEntryName } from "../apps/desktop/src/app/DesktopEarlyElectronStartup.ts";
import { resolveDesktopBuildIconAssets } from "./build-desktop-artifact.ts";
import { resolveWebIconOverrides, type WebAssetBrand } from "./lib/brand-assets.ts";

const repoRoot = Effect.gen(function* () {
  const path = yield* Path.Path;
  return yield* path.fromFileUrl(new URL("..", import.meta.url));
});

const readRepoFile = (relativePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* repoRoot;
    return yield* fs.readFileString(path.join(root, relativePath));
  });

const repoFileExists = (relativePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* repoRoot;
    return yield* fs.exists(path.join(root, relativePath));
  });

describe("Sled branding and T3 isolation invariants", () => {
  it("resolves Sled desktop and web icon assets for every channel", () => {
    for (const development of [false, true]) {
      const icons = resolveDesktopBuildIconAssets(development);
      assert.include(icons.macIconPng, "apps/desktop/branding/sled-icon");
      assert.include(icons.linuxIconPng, "apps/desktop/branding/sled-icon");
      assert.include(icons.windowsIconIco, "apps/desktop/branding/sled-icon");
    }

    for (const brand of ["development", "nightly", "production"] satisfies WebAssetBrand[]) {
      const overrides = resolveWebIconOverrides(brand, "dist/client");
      assert.isAbove(overrides.length, 0);
      for (const override of overrides) {
        assert.include(override.sourceRelativePath, "assets/branding/sled-");
      }
    }
  });

  it.effect("keeps desktop packaging, updater cache, launcher, and Linux identity off T3 IDs", () =>
    Effect.gen(function* () {
      assert.equal(resolveLinuxDesktopEntryName(false), "com.samoyedlabs.SledCode.desktop");
      assert.equal(
        resolveLinuxDesktopEntryName(true),
        "com.samoyedlabs.SledCode.Development.desktop",
      );

      const buildArtifact = yield* readRepoFile("scripts/build-desktop-artifact.ts");
      assert.include(buildArtifact, 'name: "sled-code"');
      assert.notInclude(buildArtifact, 'name: "t3code"');
      assert.include(buildArtifact, 'StartupWMClass: "com.samoyedlabs.SledCode"');
      assert.notInclude(buildArtifact, "com.t3tools.T3Code");
      assert.notInclude(buildArtifact, "com.t3tools.t3code.metainfo.xml");

      const metainfo = yield* readRepoFile(
        "apps/desktop/resources/linux/com.samoyedlabs.sled.desktop.metainfo.xml",
      );
      assert.include(metainfo, "<id>com.samoyedlabs.sled.desktop</id>");
      assert.include(metainfo, '<developer id="com.samoyedlabs">');
      assert.notInclude(metainfo, "com.t3tools");

      const launcher = yield* readRepoFile("apps/desktop/scripts/electron-launcher.mjs");
      assert.notInclude(launcher, "com.t3tools.t3code");

      const gnomeCapture = yield* readRepoFile("apps/desktop/gnome-extension/captureService.js");
      assert.notInclude(gnomeCapture, "com.t3tools.T3Code");

      const kdeCapture = yield* readRepoFile("apps/desktop/src/snapShot/KdeSnapShot.ts");
      assert.notInclude(kdeCapture, "com.t3tools.T3Code");

      const installerNsh = yield* readRepoFile("apps/desktop/resources/installer.nsh");
      assert.include(installerNsh, 'WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"');
      assert.include(installerNsh, 'WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("uses Sled branding in docs and universal links association", () =>
    Effect.gen(function* () {
      const aasa = yield* readRepoFile(
        "apps/web/public/.well-known/apple-app-site-association.json",
      );
      assert.include(aasa, "WYW7983W9W.com.samoyedlabs.sled");
      assert.notInclude(aasa, "ARK85ZXQ4Z");
      assert.notInclude(aasa, "com.t3tools.t3code");

      const docsConfig = yield* readRepoFile("apps/docs/blume.config.ts");
      assert.include(docsConfig, 'title: "Sled Code Docs"');
      assert.notInclude(docsConfig, "T3 Code Docs");
      assert.notInclude(docsConfig, "pingdotgg");
      assert.isTrue(yield* repoFileExists("apps/docs/public/sled-mark.png"));
      assert.isFalse(yield* repoFileExists("apps/docs/public/logo.svg"));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "keeps mobile-nitro iOS and Android widgets, intents, and manifests on Sled branding",
    () =>
      Effect.gen(function* () {
        assert.isTrue(
          yield* repoFileExists(
            "apps/mobile-nitro/ios/ReactNitroWidgets/Assets.xcassets/SledMark.imageset/SledMark.png",
          ),
        );
        assert.isFalse(
          yield* repoFileExists(
            "apps/mobile-nitro/ios/ReactNitroWidgets/Assets.xcassets/T3Mark.imageset",
          ),
        );
        assert.isFalse(
          yield* repoFileExists(
            "apps/mobile-nitro/ios/ReactNitro/Assets.xcassets/T3Wordmark.imageset",
          ),
        );
        assert.isTrue(
          yield* repoFileExists(
            "apps/mobile-nitro/android/app/src/main/res/drawable-nodpi/agent_activity_mark.png",
          ),
        );
        assert.isFalse(
          yield* repoFileExists(
            "apps/mobile-nitro/android/app/src/main/res/drawable/agent_activity_mark.xml",
          ),
        );

        for (const file of [
          "apps/mobile-nitro/ios/ReactNitroWidgets/WidgetModels.swift",
          "apps/mobile-nitro/ios/ReactNitroWidgets/AgentActivityWidget.swift",
          "apps/mobile-nitro/ios/ReactNitroWidgets/HomeWidget.swift",
          "apps/mobile-nitro/ios/T3Intents/T3Intents.swift",
          "apps/mobile-nitro/ios/T3Intents/T3IntentDispatch.swift",
          "apps/mobile-nitro/android/app/src/main/res/values/strings.xml",
          "apps/mobile-nitro/android/app/src/main/res/layout/widget_agent_activity.xml",
          "apps/mobile-nitro/android/app/src/main/java/com/t3tools/nitrotrial/AgentActivityWidgetProvider.kt",
          "apps/mobile-nitro/Modules/T3Platform/android/src/main/java/com/margelo/nitro/app/t3platform/T3FirebaseMessagingService.kt",
          "apps/mobile-nitro/Modules/T3Platform/android/src/main/java/com/margelo/nitro/app/t3platform/HybridT3Platform.kt",
          "apps/mobile-nitro/Modules/T3Platform/android/src/main/java/com/margelo/nitro/app/t3platform/T3AndroidOSIntegrations.kt",
        ]) {
          const content = yield* readRepoFile(file);
          assert.notInclude(content, "T3 Code", `${file} should not ship T3 Code user-facing copy`);
          assert.notInclude(content, 'Image("T3Mark")', `${file} should not reference T3Mark`);
        }

        const androidManifest = yield* readRepoFile(
          "apps/mobile-nitro/android/app/src/main/AndroidManifest.xml",
        );
        assert.include(androidManifest, 'android:host="app.samoyedlabs.com"');
        assert.notInclude(androidManifest, "app.t3.codes");
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
