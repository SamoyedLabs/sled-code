#!/bin/bash
# Only fixed labels leave this step. A missing or stale snapshot uses GitHub-hosted jobs.
# Trust for local runners is verified strictly from GitHub's own environment and event payload.
set -euo pipefail
mac=macos-15
ios=xcode-27
host=macos-15
lint_mac=xcode-27
linux=ubuntu-24.04
lint=ubuntu-24.04
build=ubuntu-24.04
test_runner=ubuntu-24.04
server=ubuntu-24.04
wsl=0
# One job per GitHub runner; a Mac has the cores to run every part in a single job.
mobile='[{"runner":"ubuntu-24.04","part":"unit 1/2","tests":"--project unit --shard=1/2","compiler":""},{"runner":"ubuntu-24.04","part":"unit 2/2","tests":"--project unit --shard=2/2","compiler":""},{"runner":"ubuntu-24.04","part":"react 1/3","tests":"--project react --shard=1/3","compiler":"1/3"},{"runner":"ubuntu-24.04","part":"react 2/3","tests":"--project react --shard=2/3","compiler":"2/3"},{"runner":"ubuntu-24.04","part":"react 3/3","tests":"--project react --shard=3/3","compiler":"3/3"}]'
web_unit='[{"runner":"ubuntu-24.04","shard":"1/2"},{"runner":"ubuntu-24.04","shard":"2/2"}]'
# The server tests are split into 16 shards of one busy core each. A Mac runs eight at once in
# about the time a hosted runner needs for one.
server_macs=0

ALLOWED_PR_ACTORS="RaajYedida"

is_allowed_actor() {
  local actor="${1:-}"
  [[ -n "$actor" ]] || return 1
  for allowed in $ALLOWED_PR_ACTORS; do
    if [[ "$actor" == "$allowed" ]]; then
      return 0
    fi
  done
  return 1
}

if [[ "$GITHUB_REPOSITORY" == SamoyedLabs/sled-code ]] &&
  jq -e --argjson now "${CAPACITY_NOW:-$(date +%s)}" '(.at | type == "number") and ($now - .at | . >= 0 and . < 300)' <<< "${CAPACITY:-}" >/dev/null 2>&1; then
  available() { jq -e --arg key "$1" '.[$key] == true' <<< "$CAPACITY" >/dev/null; }
  if available blacksmith; then
    lint_mac=blacksmith-6vcpu-macos-27
    host=blacksmith-6vcpu-macos-26
    linux=blacksmith-8vcpu-ubuntu-2404
    lint=blacksmith-8vcpu-ubuntu-2404
    test_runner=blacksmith-8vcpu-ubuntu-2404
  fi
  if available sengi; then
    server=sengi-basic-4-ubuntu-2404
  fi

  trusted_release=false
  trusted_ci=false

  if [[ "$GITHUB_REF" == refs/heads/main ]]; then
    if [[ "$GITHUB_EVENT_NAME" == push ]]; then
      trusted_release=true
      trusted_ci=true
    elif [[ "$GITHUB_EVENT_NAME" == workflow_run || "$GITHUB_EVENT_NAME" == schedule ]]; then
      trusted_release=true
    elif [[ "$GITHUB_EVENT_NAME" == workflow_dispatch ]] &&
      is_allowed_actor "${GITHUB_ACTOR:-}" && is_allowed_actor "${GITHUB_TRIGGERING_ACTOR:-}"; then
      trusted_release=true
    fi
  elif [[ "$GITHUB_EVENT_NAME" == pull_request && "${SLED_LOCAL_PR_READY:-false}" == true ]]; then
    if [[ -n "${GITHUB_EVENT_PATH:-}" && -f "${GITHUB_EVENT_PATH}" ]] &&
      is_allowed_actor "${GITHUB_ACTOR:-}" &&
      is_allowed_actor "${GITHUB_TRIGGERING_ACTOR:-${GITHUB_ACTOR:-}}"; then
      pr_head=$(jq -r '.pull_request.head.repo.full_name // ""' "$GITHUB_EVENT_PATH")
      pr_base=$(jq -r '.pull_request.base.repo.full_name // ""' "$GITHUB_EVENT_PATH")
      pr_author=$(jq -r '.pull_request.user.login // ""' "$GITHUB_EVENT_PATH")
      sender=$(jq -r '.sender.login // ""' "$GITHUB_EVENT_PATH")
      if [[ "$pr_head" == "SamoyedLabs/sled-code" && "$pr_base" == "SamoyedLabs/sled-code" ]] &&
        is_allowed_actor "$pr_author" && is_allowed_actor "$sender"; then
        trusted_ci=true
      fi
    fi
  fi

  if [[ "$trusted_release" == true ]]; then
    if available mac; then mac=sled-mac-release; fi
    if available ios; then ios=sled-ios-27; fi
  fi

  if [[ "$trusted_ci" == true ]]; then
    wsl_total=$(jq -r '.wsl | if type == "number" and . >= 0 and . <= 4 then floor else 0 end' <<< "$CAPACITY")
    # Route each job to the local machine proven fastest for it. Mac jobs queue when every Mac is busy.
    if available mac; then
      host=sled-mac-release
      test_runner=sled-mac-release
    fi
    mac_idle=$(jq -r '.mac_idle | if type == "number" then floor else 0 end' <<< "$CAPACITY")
    if available mac && [[ "${RUN_TEST_SERVER:-true}" != false ]]; then
      # The package tests queue for a Mac either way, so they keep one of the idle ones.
      server_macs=$mac_idle
      if [[ "${RUN_TEST:-true}" != false ]]; then server_macs=$((mac_idle - 1)); fi
      server_macs=$((server_macs > 2 ? 2 : server_macs < 0 ? 0 : server_macs))
      mac_idle=$((mac_idle - server_macs))
    fi
    if available mac && (( mac_idle >= 1 )); then
      mobile='[{"runner":"sled-mac-release","part":"all","tests":"--project unit --project react","compiler":"1/3 2/3 3/3"}]'
    fi
    if available mac && (( mac_idle >= 2 )); then
      web_unit='[{"runner":"sled-mac-release","shard":"1/1"}]'
    fi
    if available mac_lint; then
      lint_mac=sled-mac-lint
    fi
    if (( wsl_total >= 1 )); then
      lint=sled-wsl-server
      linux=sled-wsl-server
    fi
    if (( wsl_total >= 2 )); then
      build=sled-wsl-server
    fi
    if [[ "$test_runner" != sled-mac-release ]] && (( wsl_total >= 3 )); then
      test_runner=sled-wsl-server
    fi
    reserved=0
    if [[ "${RUN_LINT:-true}" != false && "$lint" == sled-wsl-server ]]; then
      reserved=$((reserved + 1))
    fi
    if [[ "${RUN_BUILD:-true}" != false && "$build" == sled-wsl-server ]]; then
      reserved=$((reserved + 1))
    fi
    if [[ "${RUN_TEST:-true}" != false && "$test_runner" == sled-wsl-server ]]; then
      reserved=$((reserved + 1))
    fi
    wsl=$((wsl_total > reserved ? wsl_total - reserved : 0))
  fi
fi

# Free WSL runners and up to eight Sengi runners take what the Macs leave, one shard each.
sengi=0
if [[ "$server" == sengi-* ]]; then sengi=8; fi
server_tests=$(jq -cn --argjson macs "$server_macs" --argjson wsl "$wsl" --argjson sengi "$sengi" --arg sengi_label "$server" '
  ([range($macs) | {runner: "sled-mac-release", shards: [range(. * 8 + 1; . * 8 + 9)]}]
    + [range($macs * 8 + 1; 17) | {
        runner: ((. - $macs * 8) as $n
          | if $n <= $wsl then "sled-wsl-server" elif $n <= $wsl + $sengi then $sengi_label else "ubuntu-24.04" end),
        shards: [.]
      }])
  | map({runner, part: (if (.shards | length) > 1 then "\(.shards[0])-\(.shards[-1])" else "\(.shards[0])" end),
         shards: (.shards | map(tostring) | join(" "))})')

{
  echo "mac=$mac"
  echo "ios=$ios"
  echo "host=$host"
  echo "lint_mac=$lint_mac"
  echo "linux=$linux"
  echo "lint=$lint"
  echo "build=$build"
  echo "test=$test_runner"
  echo "mobile=$mobile"
  echo "web_unit=$web_unit"
  echo "server=$server_tests"
} | tee -a "$GITHUB_OUTPUT"
