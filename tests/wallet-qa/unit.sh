#!/usr/bin/env bash
# Runs Zallet's own tests for z_sendmany source policies on both revisions.
# Usage: unit.sh WORK_DIR OUT_DIR   WORK_DIR is the one given to build.sh.
# The third run puts the tests added by zallet#756 on the code before it.
set -euo pipefail

tests=zallet-core/src/components/json_rpc/methods/z_send_many.rs
work=$(realpath "${1:?usage: unit.sh WORK_DIR OUT_DIR}")
out=$(realpath -m "${2:?usage: unit.sh WORK_DIR OUT_DIR}")
mkdir -p "$out/log"

run() { # NAME DIR TARGET_DIR
  echo "## $1, code at $(git -C "$2" rev-parse --short=10 HEAD)"
  (cd "$2" && CARGO_INCREMENTAL=0 CARGO_TARGET_DIR="$3" cargo test --locked --jobs "${JOBS:-4}" \
    --package zallet-core --features zcashd-import,rpc-cli --lib methods::z_send_many::tests) \
    > "$out/log/unit-$1.log" 2>&1 || true
  local log=$out/log/unit-$1.log
  grep -oE 'tests::[a-z_]+ \.\.\. (ok|FAILED)' "$log" | sort -u
  # The two sides of a failed assertion: what the code permits, what the test wants.
  sed -nE '/^ *left: /{N;s/^ *left: `([^`]*)`, *\n *right: `([^`]*)`.*/  permits \1, test expects \2/p}' "$log" | sort
  grep '^test result' "$log" | sed 's/; finished in .*//'
}

mixed=$work/zallet-before-new-tests
[[ -d $mixed/.git ]] || git -c advice.detachedHead=false clone --quiet "$work/zallet-before" "$mixed"
git -C "$mixed" checkout --quiet --detach "$(git -C "$work/zallet-before" rev-parse HEAD)"
git -C "$work/zallet-after" show "HEAD:$tests" > "$mixed/$tests"

{
  run before "$work/zallet-before" "$work/zallet-before/target"
  run after "$work/zallet-after" "$work/zallet-after/target"
  run before-new-tests "$mixed" "$work/zallet-before/target"
} | tee "$out/unit.txt"
