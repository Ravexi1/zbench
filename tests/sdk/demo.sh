#!/usr/bin/env bash
# Runs the demo on the real SDK and checks why each run ended, not only its exit code.
# From the repository root: bash tests/sdk/demo.sh build/zbench path/to/zbench-zcash-adapter
set -euo pipefail

zbench=$1
adapter=$2
out=$(mktemp -d)
trap 'rm -r "$out"' EXIT

# expect TITLE EXIT_CODE SUMMARY_REGEX CHECK_ARGS...
expect() {
  local title=$1 code=$2 summary=$3 status=0
  shift 3
  "$zbench" check "$@" --out "$out/report.json" 2>"$out/summary" || status=$?
  if [[ $status -ne $code ]] || ! grep -Eqx "$summary" "$out/summary"; then
    echo "FAILED  $title"
    echo "  wanted exit $code: $summary"
    echo "  got exit $status: $(cat "$out/summary")"
    exit 1
  fi
  echo "ok  $title (exit $status: $(cat "$out/summary"))"
}

violation='fail candidate/FORBIDDEN_SOURCE candidate/POLICY_DRIFT'

expect "the dropped setting is caught and reduced" 1 "$violation notes=7->3 .*" \
  cases/noisy.json --adapter "$adapter" --small "$out/small.json"
expect "the reduced case fails for the same reason" 1 "$violation" \
  "$out/small.json" --adapter "$adapter"
expect "the restored setting passes" 0 "pass" \
  "$out/small.json" --adapter "$adapter" --candidate respect
expect "a funded payment is still allowed" 0 "pass" \
  cases/funded.json --adapter "$adapter" --candidate respect
expect "a missing adapter is an error, not a pass" 2 \
  "incomplete baseline/ADAPTER_START candidate/ADAPTER_START" \
  cases/pool-001.json --adapter "$out/missing"
