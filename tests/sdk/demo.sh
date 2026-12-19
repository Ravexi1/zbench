#!/usr/bin/env bash
# Runs the demo on the real SDK and checks why each run ended, not only its exit code.
# From the repository root: bash tests/sdk/demo.sh build/zbench path/to/zbench-zcash-adapter
set -euo pipefail

zbench=$1
adapter=$2
out=$(mktemp -d)
trap 'rm -r "$out"' EXIT

# expect TITLE EXIT_CODE SUMMARY_REGEX "BASELINE_STATUS CANDIDATE_STATUS" CHECK_ARGS...
expect() {
  local title=$1 code=$2 summary=$3 plans=$4 status=0 actual
  shift 4
  rm -f "$out/report.json"
  "$zbench" check "$@" --out "$out/report.json" 2>"$out/summary" || status=$?
  if [[ $status -ne $code ]] || ! grep -Eqx "$summary" "$out/summary"; then
    echo "FAILED  $title"
    echo "  wanted exit $code: $summary"
    echo "  got exit $status: $(cat "$out/summary")"
    exit 1
  fi

  # A correct refusal and a funded payment both print "pass". Check the SDK outcomes too.
  actual=$(python3 -c '
import json, sys
report = json.load(sys.stdin)
print(report["baseline"]["status"], report["candidate"]["status"])
' < "$out/report.json")
  if [[ $actual != "$plans" ]]; then
    echo "FAILED  $title (expected $plans, got $actual)"
    exit 1
  fi
  echo "ok  $title (exit $status: $(cat "$out/summary"), $actual)"
}

violation='fail candidate/FORBIDDEN_SOURCE candidate/POLICY_DRIFT'

expect "the dropped setting is caught and reduced" 1 "$violation notes=7->3 .*" "insufficient planned" \
  cases/noisy.json --adapter "$adapter" --small "$out/small.json"
expect "the reduced case fails for the same reason" 1 "$violation" "insufficient planned" \
  "$out/small.json" --adapter "$adapter"
expect "the restored setting refuses the payment" 0 "pass" "insufficient insufficient" \
  "$out/small.json" --adapter "$adapter" --candidate respect
expect "a funded payment is still allowed" 0 "pass" "planned planned" \
  cases/funded.json --adapter "$adapter" --candidate respect
expect "a missing adapter is an error, not a pass" 2 \
  "incomplete baseline/ADAPTER_START candidate/ADAPTER_START" "error error" \
  cases/pool-001.json --adapter "$out/missing"

# CI also catches a stale self-contained build, including its recorded examples.
python3 tools/build_demo.py "$zbench" "$adapter" --check
