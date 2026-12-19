#!/usr/bin/env bash
# Runs Zallet's own tests for z_sendmany source policies on both revisions.
# Usage: unit.sh WORK_DIR OUT_DIR   WORK_DIR is the one given to build.sh.
# The third run puts the tests added by zallet#756 on the code before it.
set -euo pipefail
export LC_ALL=C

tests=zallet-core/src/components/json_rpc/methods/z_send_many.rs
reference=$(realpath "$(dirname "$0")/../../evidence/wallet-qa")
work=$(realpath "${1:?usage: unit.sh WORK_DIR OUT_DIR}")
out=$(realpath -m "${2:?usage: unit.sh WORK_DIR OUT_DIR}")
[[ $out != "$reference" ]] || { echo "Use a separate output directory" >&2; exit 2; }
mkdir -p "$out/log"

run() { # NAME DIR TARGET_DIR EXPECTED_EXIT
  local status=0 log=$out/log/unit-$1.log
  echo "## $1, code at $(git -C "$2" rev-parse --short=10 HEAD)"
  (cd "$2" && CARGO_INCREMENTAL=0 CARGO_TARGET_DIR="$3" cargo test --locked --jobs "${JOBS:-4}" \
    --package zallet-core --features zcashd-import,rpc-cli --lib methods::z_send_many::tests) \
    > "$log" 2>&1 || status=$?
  if [[ $status != "$4" ]]; then
    echo "$1: cargo test exited $status, expected $4. See $log" >&2
    return 1
  fi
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
  run before "$work/zallet-before" "$work/zallet-before/target" 0
  run after "$work/zallet-after" "$work/zallet-after/target" 0
  # Only the old code with the two new tests should fail. Check which tests below.
  run before-new-tests "$mixed" "$work/zallet-before/target" 101
} | tee "$out/unit.txt"
diff -u "$reference/unit.txt" "$out/unit.txt"
