#!/usr/bin/env bash
# Prepares the checksum-pinned WebRTC framework in apps/mobile's remote desktop module, which both
# mobile apps link, and copies its licence notices into vendor/.
set -euo pipefail
[[ "$(uname)" == "Darwin" ]] || exit 0
module="$(cd "$(dirname "$0")/.." && pwd)"
repo="$module/../../../.."
notices="$repo/apps/mobile/modules/t3-remote-desktop/Vendor"
framework="$notices/../Frameworks/LiveKitWebRTC.xcframework"
stamp="$module/vendor/.webrtc"
fingerprint="$(cd "$repo" && cat sources.lock.json "$notices"/LiveKitWebRTC-* | shasum -a 256)"
if [[ -d "$framework" && -f "$stamp" && "$(cat "$stamp")" == "$fingerprint" ]]; then
  exit 0
fi
python3 "$repo/scripts/sled/prepare-native.py"
rm -rf "$module/vendor"
mkdir -p "$module/vendor/notices"
cp "$notices"/LiveKitWebRTC-LICENSE.txt "$notices"/LiveKitWebRTC-THIRD-PARTY-NOTICES.txt "$module/vendor/notices/"
echo "$fingerprint" > "$stamp"
