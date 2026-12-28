// oxlint-disable effecttsgo/node-builtin-import -- This test exercises a standalone Node launcher outside the Effect runtime.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { privateDesktopLaunchEnvironment } from "./private-desktop-launch.ts";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { createBuildConfig } from "./build-desktop-artifact.ts";

const readWindowsSigning = Schema.decodeUnknownSync(
  Schema.Struct({
    verifyUpdateCodeSignature: Schema.Boolean,
    signtoolOptions: Schema.Struct({ publisherName: Schema.Array(Schema.String) }),
  }),
);

const readMac = Schema.decodeUnknownSync(
  Schema.Struct({
    mac: Schema.Struct({
      extendInfo: Schema.Record(Schema.String, Schema.Unknown),
      type: Schema.optional(Schema.String),
      notarize: Schema.optional(Schema.Boolean),
      sign: Schema.optional(Schema.String),
      identity: Schema.optional(Schema.String),
    }),
  }),
);

it.effect("private desktop launch preserves its isolated profile when opened in Finder", () =>
  Effect.gen(function* () {
    const config = yield* createBuildConfig(
      "mac",
      "zip",
      "0.1.4-nightly.20261028.3824",
      false,
      false,
      undefined,
      undefined,
    );
    assert.strictEqual(config.appId, "com.samoyedlabs.sled.bots-preview");
    assert.strictEqual(config.productName, "Sled Bots Preview");
    assert.strictEqual(readMac(config).mac.type, "development");
    assert.strictEqual(readMac(config).mac.notarize, false);
    assert.match(readMac(config).mac.sign ?? "", /sign-private-desktop\.cjs$/);
    assert.strictEqual(readMac(config).mac.identity, "Fixture");
    assert.deepStrictEqual(readMac(config).mac.extendInfo.LSEnvironment, {
      T3CODE_HOME: "/private/t3-remote-desktop",
      T3CODE_DISABLE_AUTO_UPDATE: "true",
      T3CODE_DESKTOP_APP_NAME: "Sled Bots Preview",
      T3CODE_RELAY_URL: "https://relay.example.test",
      T3CODE_CLERK_PUBLISHABLE_KEY: "pk_test_public",
      T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: "public-client",
      T3CODE_CLERK_JWT_TEMPLATE: "public-template",
    });
  }).pipe(
    Effect.provide([
      NodeServices.layer,
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            T3CODE_DESKTOP_PRIVATE_BUILD: "true",
            T3CODE_DESKTOP_PRIVATE_APP_ID: "com.samoyedlabs.sled.bots-preview",
            T3CODE_DESKTOP_PRIVATE_NAME: "Sled Bots Preview",
            T3_REMOTE_SIGNING_IDENTITY: "Apple Development: Fixture",
            T3CODE_DESKTOP_PRIVATE_HOME: "/private/t3-remote-desktop",
            T3CODE_RELAY_URL: "https://relay.example.test",
            T3CODE_CLERK_PUBLISHABLE_KEY: "pk_test_public",
            T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: "public-client",
            T3CODE_CLERK_JWT_TEMPLATE: "public-template",
            PRIVATE_API_TOKEN: "must-never-be-bundled",
          },
        }),
      ),
    ]),
  ),
);

it.effect("private desktop launch settings do not change normal packages", () =>
  Effect.gen(function* () {
    const config = yield* createBuildConfig(
      "mac",
      "zip",
      "0.1.4-nightly.20261028.3824",
      false,
      false,
      undefined,
      undefined,
    );
    assert.isUndefined(readMac(config).mac.extendInfo.LSEnvironment);
  }).pipe(
    Effect.provide([
      NodeServices.layer,
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            T3CODE_DESKTOP_PRIVATE_HOME: "/private/t3-remote-desktop",
          },
        }),
      ),
    ]),
  ),
);

it.effect("private desktop launch refuses a missing isolated profile", () =>
  Effect.gen(function* () {
    const result = yield* Effect.exit(
      createBuildConfig(
        "mac",
        "zip",
        "0.1.4-nightly.20261028.3824",
        false,
        false,
        undefined,
        undefined,
      ),
    );
    assert.isTrue(Exit.isFailure(result));
  }).pipe(
    Effect.provide([
      NodeServices.layer,
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            T3CODE_DESKTOP_PRIVATE_BUILD: "true",
          },
        }),
      ),
    ]),
  ),
);

it.effect("private desktop launch refuses a relative profile", () =>
  Effect.gen(function* () {
    const result = yield* Effect.exit(
      createBuildConfig(
        "mac",
        "zip",
        "0.1.4-nightly.20261028.3824",
        false,
        false,
        undefined,
        undefined,
      ),
    );
    assert.isTrue(Exit.isFailure(result));
  }).pipe(
    Effect.provide([
      NodeServices.layer,
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            T3CODE_DESKTOP_PRIVATE_BUILD: "true",
            T3CODE_DESKTOP_PRIVATE_HOME: "relative-profile",
          },
        }),
      ),
    ]),
  ),
);

it.effect(
  "private project profile inside the projects directory stays isolated from live userdata",
  () =>
    Effect.sync(() => {
      const home = NodePath.join(
        NodeOS.homedir(),
        ".t3",
        "projects",
        "remote-test",
        ".tools",
        "home",
      );
      assert.strictEqual(privateDesktopLaunchEnvironment(home, {}).T3CODE_HOME, home);
      assert.throws(() =>
        privateDesktopLaunchEnvironment(NodePath.join(NodeOS.homedir(), ".t3"), {}),
      );
      assert.throws(() =>
        privateDesktopLaunchEnvironment(
          NodePath.join(NodeOS.homedir(), ".t3", "userdata", "nested"),
          {},
        ),
      );
    }),
);

it("private Finder launches retain Dev display and storage-stage branding", () => {
  const environment = privateDesktopLaunchEnvironment(
    "/private/dev-profile",
    {},
    {
      displayName: " Sled Code (Dev) ",
      stageLabel: "Dev",
    },
  );
  assert.equal(environment.T3CODE_DESKTOP_APP_NAME, "Sled Code (Dev)");
  assert.equal(environment.T3CODE_DESKTOP_STAGE_LABEL, "Dev");
  assert.equal(environment.T3CODE_HOME, "/private/dev-profile");
  assert.isUndefined(environment.VITE_DEV_SERVER_URL);
});

it("portable updater opt-in preserves public settings and excludes account paths", () => {
  assert.deepStrictEqual(
    privateDesktopLaunchEnvironment(
      "/private/build-home",
      {},
      { automaticUpdates: true, portable: true },
    ),
    {
      SLED_PORTABLE_PROFILE: "true",
      T3CODE_DISABLE_AUTO_UPDATE: "false",
    },
  );
  assert.strictEqual(
    privateDesktopLaunchEnvironment("/private/build-home", {}).T3CODE_DISABLE_AUTO_UPDATE,
    "true",
  );
});

it.effect("Windows updater opt-in pins its publisher and portable profile", () =>
  Effect.gen(function* () {
    const config = yield* createBuildConfig(
      "win",
      "nsis",
      "0.1.7",
      false,
      false,
      undefined,
      undefined,
    );
    assert.strictEqual(config.appId, "com.samoyedlabs.sled.desktop");
    assert.deepStrictEqual(config.nsis, {
      differentialPackage: true,
      include: "apps/desktop/resources/installer.nsh",
      guid: "bd88ed23-0b57-5535-ad77-71452fcd571a",
    });
    assert.deepStrictEqual(config.extraMetadata, {
      sledPrivateEnvironment: {
        SLED_PORTABLE_PROFILE: "true",
        T3CODE_DISABLE_AUTO_UPDATE: "false",
        T3CODE_DESKTOP_APP_NAME: "Sled Code",
        T3CODE_DESKTOP_APP_USER_MODEL_ID: "com.samoyedlabs.sled.desktop",
      },
    });
    assert.strictEqual(config.forceCodeSigning, true);
    const win = readWindowsSigning(config.win);
    assert.strictEqual(win.verifyUpdateCodeSignature, true);
    assert.deepStrictEqual(win.signtoolOptions.publisherName, ["Sled Owner"]);
  }).pipe(
    Effect.provide([
      NodeServices.layer,
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            T3CODE_DESKTOP_PRIVATE_BUILD: "true",
            SLED_DESKTOP_PORTABLE: "true",
            SLED_DESKTOP_AUTO_UPDATE: "true",
            SLED_WINDOWS_PUBLISHER_NAME: "Sled Owner",
            T3CODE_DESKTOP_UPDATE_REPOSITORY: "SamoyedLabs/sled-code",
          },
        }),
      ),
    ]),
  ),
);
