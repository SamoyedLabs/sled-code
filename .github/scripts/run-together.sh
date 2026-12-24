#!/bin/bash
# Run each argument as a command, all at once. Prints every log and fails if any command failed.
set -uo pipefail
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
pids=()
for i in $(seq 0 $(($# - 1))); do
  command="${@:i+1:1}"
  (
    started=$SECONDS
    bash -c "$command" > "$logs/$i" 2>&1
    status=$?
    echo $((SECONDS - started)) > "$logs/$i.seconds"
    exit $status
  ) &
  pids+=($!)
done
failed=0
for i in "${!pids[@]}"; do
  command="${@:i+1:1}"
  status=0
  wait "${pids[$i]}" || status=$?
  if ((status == 0)); then
    echo "::group::PASS in $(cat "$logs/$i.seconds")s: $command"
    cat "$logs/$i"
    echo "::endgroup::"
  else
    # Outside a group, so the reason is visible without unfolding anything.
    cat "$logs/$i"
    echo "::error::Failed with exit $status: $command"
    failed=1
  fi
done
exit $failed
