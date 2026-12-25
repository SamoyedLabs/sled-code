"use strict";

// Adds the extension that puts a project's icon on a notification as it arrives.

const fs = require("node:fs");
const path = require("node:path");
const {
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
} = require("expo/config-plugins");

const TARGET_NAME = "SledNotifications";
const SOURCE = path.resolve(__dirname, "../../../native/notification-service");
const SOURCE_FILES = [
  "NotificationService.swift",
  "Info.plist",
  "NotificationService.entitlements",
];

const appendUnique = (list, value) => [...new Set([...(list ?? []), value])];

function withExtensionFiles(config) {
  return withDangerousMod(config, [
    "ios",
    (cfg) => {
      const directory = path.join(cfg.modRequest.platformProjectRoot, TARGET_NAME);
      fs.mkdirSync(directory, { recursive: true });
      for (const file of SOURCE_FILES) {
        fs.copyFileSync(path.join(SOURCE, file), path.join(directory, file));
      }
      return cfg;
    },
  ]);
}

function withExtensionTarget(config, { bundleIdentifier, appGroup, deploymentTarget }) {
  return withXcodeProject(config, (cfg) => {
    const project = cfg.modResults;
    if (project.pbxTargetByName(TARGET_NAME)) return cfg;
    // addTarget drops the app's dependency on the new target when these sections are missing.
    project.hash.project.objects.PBXTargetDependency ??= {};
    project.hash.project.objects.PBXContainerItemProxy ??= {};

    const target = project.addTarget(TARGET_NAME, "app_extension", TARGET_NAME, bundleIdentifier);
    project.addBuildPhase(
      ["NotificationService.swift"],
      "PBXSourcesBuildPhase",
      "Sources",
      target.uuid,
    );
    project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
    const group = project.addPbxGroup(SOURCE_FILES, TARGET_NAME, TARGET_NAME);
    project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);

    const lists = project.pbxXCConfigurationList();
    const configurations = project.pbxXCBuildConfigurationSection();
    for (const { value } of lists[target.pbxNativeTarget.buildConfigurationList]
      .buildConfigurations) {
      Object.assign(configurations[value].buildSettings, {
        APPLICATION_EXTENSION_API_ONLY: "YES",
        APP_DISPLAY_NAME: `"${cfg.name}"`,
        CODE_SIGN_ENTITLEMENTS: `"${TARGET_NAME}/NotificationService.entitlements"`,
        CODE_SIGN_STYLE: "Automatic",
        CURRENT_PROJECT_VERSION: `"${cfg.ios?.buildNumber ?? "1"}"`,
        ...(cfg.ios?.appleTeamId ? { DEVELOPMENT_TEAM: cfg.ios.appleTeamId } : {}),
        GENERATE_INFOPLIST_FILE: "YES",
        INFOPLIST_FILE: `"${TARGET_NAME}/Info.plist"`,
        IPHONEOS_DEPLOYMENT_TARGET: deploymentTarget,
        MARKETING_VERSION: `"${cfg.version}"`,
        SWIFT_VERSION: "5.0",
        T3_APP_GROUP: `"${appGroup}"`,
        TARGETED_DEVICE_FAMILY: '"1,2"',
      });
    }
    return cfg;
  });
}

module.exports = function withNotificationProjectIcons(config, options) {
  config = withEntitlementsPlist(config, (cfg) => {
    cfg.modResults["com.apple.developer.usernotifications.communication"] = true;
    cfg.modResults["com.apple.security.application-groups"] = appendUnique(
      cfg.modResults["com.apple.security.application-groups"],
      options.appGroup,
    );
    return cfg;
  });
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.NSUserActivityTypes = appendUnique(
      cfg.modResults.NSUserActivityTypes,
      "INSendMessageIntent",
    );
    return cfg;
  });
  config = withExtensionFiles(config);
  return withExtensionTarget(config, options);
};
