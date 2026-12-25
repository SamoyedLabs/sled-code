// macOS tracks Local Network permission by the UUID inside each executable. Electron ships the
// same ones to every app, so Sled Code and T3 Code get confused for each other when both are
// installed. Each app ID gets its own UUIDs, unchanged between releases.
// https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MACH_O_64_MAGIC = 0xfeedfacf;
const MACH_O_64_HEADER_SIZE = 32;
const LC_UUID = 0x1b;

function appExecutables(app) {
  const executablesIn = (bundle) => {
    const directory = path.join(bundle, "Contents/MacOS");
    return fs.readdirSync(directory).map((name) => path.join(directory, name));
  };
  const frameworks = path.join(app, "Contents/Frameworks");
  return [
    ...executablesIn(app),
    ...fs
      .readdirSync(frameworks)
      .filter((name) => name.endsWith(".app"))
      .flatMap((name) => executablesIn(path.join(frameworks, name))),
  ];
}

function appUuid(appId, executable) {
  const uuid = crypto
    .createHash("sha256")
    .update(`${appId}/${path.basename(executable)}`)
    .digest()
    .subarray(0, 16);
  uuid[6] = (uuid[6] & 0x0f) | 0x80;
  uuid[8] = (uuid[8] & 0x3f) | 0x80;
  return uuid;
}

function uuidOffset(binary, executable) {
  if (binary.readUInt32LE(0) !== MACH_O_64_MAGIC)
    throw new Error(`Expected a single-architecture 64-bit Mach-O: ${executable}`);
  let offset = MACH_O_64_HEADER_SIZE;
  for (let remaining = binary.readUInt32LE(16); remaining > 0; remaining--) {
    if (binary.readUInt32LE(offset) === LC_UUID) return offset + 8;
    offset += binary.readUInt32LE(offset + 4);
  }
  throw new Error(`Mach-O has no UUID: ${executable}`);
}

/** Invalidates the executables' signatures, so the app must be signed afterwards. */
function setAppUuids(app, appId) {
  for (const executable of appExecutables(app)) {
    const binary = fs.readFileSync(executable);
    appUuid(appId, executable).copy(binary, uuidOffset(binary, executable));
    fs.writeFileSync(executable, binary);
  }
}

function verifyAppUuids(app, appId) {
  for (const executable of appExecutables(app)) {
    const binary = fs.readFileSync(executable);
    const offset = uuidOffset(binary, executable);
    if (!appUuid(appId, executable).equals(binary.subarray(offset, offset + 16)))
      throw new Error(
        `Executable does not have its app's own UUID, so macOS can confuse its permissions with another Electron app's: ${executable}`,
      );
  }
}

module.exports = { setAppUuids, verifyAppUuids };
