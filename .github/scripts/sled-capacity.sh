#!/bin/bash
# Only fixed labels leave this step. A missing or stale snapshot uses GitHub-hosted jobs.
set -euo pipefail
mac=macos-15
ios=xcode-27
host=macos-15
lint_mac=xcode-27
linux=ubuntu-24.04
server=ubuntu-24.04
wsl=0
mobile=ubuntu-24.04
if [[ "$GITHUB_REPOSITORY" == SamoyedLabs/sled-code ]] &&
  jq -e --argjson now "${CAPACITY_NOW:-$(date +%s)}" '(.at | type == "number") and ($now - .at | . >= 0 and . < 300)' <<< "${CAPACITY:-}" >/dev/null 2>&1; then
  available() { jq -e --arg key "$1" '.[$key] == true' <<< "$CAPACITY" >/dev/null; }
  if available blacksmith; then
    lint_mac=blacksmith-6vcpu-macos-27
    host=blacksmith-6vcpu-macos-26
    linux=blacksmith-8vcpu-ubuntu-2404
  fi
  if available sengi; then
    server=sengi-basic-4-ubuntu-2404
  fi
  if [[ "$GITHUB_REF" == refs/heads/main ]]; then
    if available mac; then mac=sled-mac-release; fi
    if available ios; then ios=sled-ios-27; fi
    if [[ "$GITHUB_EVENT_NAME" == push ]]; then
      if available mac; then host=sled-mac-release; fi
      if available spare; then mobile=sled-mac-release; fi
      wsl=$(jq -r '.wsl | if type == "number" and . >= 0 and . <= 4 then floor else 0 end' <<< "$CAPACITY")
    fi
  fi
fi
{
  echo "mac=$mac"
  echo "ios=$ios"
  echo "host=$host"
  echo "lint_mac=$lint_mac"
  echo "linux=$linux"
  echo "mobile=$mobile"
  echo "server=$server"
  echo "wsl=$wsl"
} | tee -a "$GITHUB_OUTPUT"
