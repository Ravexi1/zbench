#!/usr/bin/env bash
# Offline integration test for the composite action's shell steps. The checkout
# steps are supplied with two throwaway fixture trees instead of a GitHub token.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
ZBENCH_SDK=$(realpath "$1")
export ZBENCH_SDK
export GITHUB_WORKSPACE="$temp/mock wallet" GITHUB_ACTION_PATH="$root"
export GITHUB_OUTPUT="$temp/outputs" GITHUB_STEP_SUMMARY="$temp/summary"
export RUNNER_OS=Linux GITHUB_EVENT_NAME=pull_request BASE_ADAPTER='' PR_ADAPTER=''
mkdir -p "$GITHUB_WORKSPACE"
prepare() {
  : > "$GITHUB_OUTPUT"
  bash "$root/tools/action/prepare.sh"
}
reject() {
  local status=0
  prepare || status=$?
  [[ $status -eq 2 && ! -s $GITHUB_OUTPUT ]]
}
prepare
grep -qx 'build=true' "$GITHUB_OUTPUT"
export BUILD_ADAPTERS=true
WORK_DIR=$(sed -n 's/^directory=//p' "$GITHUB_OUTPUT")
export WORK_DIR
work="$GITHUB_WORKSPACE/$WORK_DIR"
for dir in base proposed; do
  mkdir -p "$work/$dir/ci"
  printf '%s\n' 'install -m755 "$ZBENCH_SDK" "$1"' > "$work/$dir/ci/build-zbench-adapter.sh"
done

check() {
  local status=0
  : > "$GITHUB_OUTPUT"
  : > "$GITHUB_STEP_SUMMARY"
  bash "$root/tools/action/compare.sh" || status=$?
  [[ $status -eq $1 ]]
  grep -qx "exit-code=$1" "$GITHUB_OUTPUT"
  grep -qx "verdict=$2" "$GITHUB_OUTPUT"
  grep -Fxq "report-dir=$work/reports" "$GITHUB_OUTPUT"
  grep -Fxq "### ZBench · $2" "$GITHUB_STEP_SUMMARY"
}
check 0 pass
[[ -s $work/reports/batch.json ]]
mv "$work/reports" "$work/passed"
echo 'exit 1' > "$work/proposed/ci/build-zbench-adapter.sh"
check 2 incomplete
[[ ! -d $work/reports ]]

BASE_ADAPTER=$ZBENCH_SDK
reject
PR_ADAPTER=$root/examples/legacy-policy
prepare
grep -qx 'build=false' "$GITHUB_OUTPUT"
# Reuse just the compiled checker in this test.
BUILD_ADAPTERS=false
check 1 fail
grep -q 'FORBIDDEN_SOURCE' "$work/reports/restricted.json"
[[ ! -e $work/reports/batch.json ]]
mv "$work/reports" "$work/failed"
PR_ADAPTER="$temp/absent"
check 2 incomplete
[[ ! -d $work/reports ]]
GITHUB_EVENT_NAME=pull_request_target
reject
BASE_ADAPTER='' PR_ADAPTER='' GITHUB_EVENT_NAME=push
reject
echo 'ok  action builds, gate, missing inputs and event guards'
