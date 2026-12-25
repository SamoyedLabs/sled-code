#!/usr/bin/env bash
# Copies the iOS slices of the checksum-pinned WebRTC framework into vendor/ for Package.swift, the
# same binary apps/mobile ships, with its licence notices.
set -euo pipefail
[[ "$(uname)" == "Darwin" ]] || exit 0
module="$(cd "$(dirname "$0")/.." && pwd)"
repo="$module/../../../.."
name="LiveKitWebRTC.xcframework"
notices="$repo/apps/mobile/modules/t3-remote-desktop/Vendor"
stamp="$module/vendor/.webrtc"
fingerprint="$(cd "$repo" && cat sources.lock.json "$notices"/LiveKitWebRTC-* | shasum -a 256)"
if [[ -f "$stamp" && "$(cat "$stamp")" == "$fingerprint" ]]; then
  exit 0
fi
python3 "$repo/scripts/prepare-webrtc.py"
rm -rf "$module/vendor"
mkdir -p "$module/vendor/$name" "$module/vendor/notices"
for slice in ios-arm64 ios-arm64_x86_64-simulator; do
  cp -cR "$repo/.tools/webrtc/$name/$slice" "$module/vendor/$name/"
done
cp "$notices"/LiveKitWebRTC-LICENSE.txt "$notices"/LiveKitWebRTC-THIRD-PARTY-NOTICES.txt "$module/vendor/notices/"
python3 - "$repo/.tools/webrtc/$name/Info.plist" "$module/vendor/$name/Info.plist" <<'PYTHON'
import plistlib, sys
with open(sys.argv[1], "rb") as source:
    manifest = plistlib.load(source)
slices = ("ios-arm64", "ios-arm64_x86_64-simulator")
manifest["AvailableLibraries"] = [
    {key: value for key, value in library.items() if key != "DebugSymbolsPath"}
    for library in manifest["AvailableLibraries"]
    if library["LibraryIdentifier"] in slices
]
with open(sys.argv[2], "wb") as target:
    plistlib.dump(manifest, target)
PYTHON
echo "$fingerprint" > "$stamp"
