// oxlint-disable effecttsgo/node-builtin-import -- a build step script, not app code.
// Names what a Release iOS build is made from: the native fingerprint, and the JavaScript exactly
// as the project emits it. Two checkouts with the same identity build the same app, which lets CD
// leave TestFlight alone when a push did not change this app. Run after `vp run prepare:native`:
//   node scripts/ios-release-identity.ts
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

import { withReleaseBundle } from "./ios-release-bundle.ts";
import { hashTree, nativeFingerprint } from "./native-fingerprint.ts";

console.log(
  withReleaseBundle((output) =>
    NodeCrypto.createHash("sha256")
      .update(nativeFingerprint("ios", NodePath.resolve(import.meta.dirname, "../../..")))
      .update(hashTree(output))
      .digest("hex"),
  ),
);
