// oxlint-disable effecttsgo/node-builtin-import -- a build step script, not app code.
// Writes the app's Release bytecode to <file> and prints what it needs to run:
//   { runtime, sha256 }
// `runtime` covers everything compiled into the app: native sources, the framework JavaScript
// that becomes native code, and image assets. An app built for a runtime can run any bytecode
// with the same one, so SledUpdates.swift accepts no other. Run after `vp run prepare:native`:
//   node scripts/ios-update.ts <file>
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { withReleaseBundle } from "./ios-release-bundle.ts";
import { hashTree, nativeFingerprint } from "./native-fingerprint.ts";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/ios-update.ts <file>");
  process.exit(1);
}

const native = nativeFingerprint("ios", NodePath.resolve(import.meta.dirname, "../../.."));
const update = withReleaseBundle((output) => {
  const bytecode = NodeFS.readFileSync(NodePath.join(output, "app/main.hbc"));
  NodeFS.writeFileSync(file, bytecode);
  // Holds the source map of the application, which changes with every edit.
  NodeFS.rmSync(NodePath.join(output, "derived/main.hbc.map"));
  return {
    runtime: NodeCrypto.createHash("sha256")
      .update(`sled-nitro-v1\0${native}\0${hashTree(NodePath.join(output, "derived"))}`)
      .digest("hex"),
    sha256: NodeCrypto.createHash("sha256").update(bytecode).digest("hex"),
  };
});
console.log(JSON.stringify(update));
