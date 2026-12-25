const { withEntitlementsPlist } = require("expo/config-plugins");

module.exports = function withoutIosPersonalTeamCapabilities(config, { push = false } = {}) {
  return withEntitlementsPlist(config, (modConfig) => {
    delete modConfig.modResults["com.apple.developer.associated-domains"];
    delete modConfig.modResults["com.apple.developer.applesignin"];
    if (push) {
      modConfig.modResults["com.apple.developer.usernotifications.time-sensitive"] = true;
    } else {
      delete modConfig.modResults["com.apple.security.application-groups"];
      delete modConfig.modResults["aps-environment"];
    }
    return modConfig;
  });
};
