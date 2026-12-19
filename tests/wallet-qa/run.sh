#!/usr/bin/env bash
# Runs both Zallet builds against a real node on a private regtest chain.
# Usage: run.sh WORK_DIR OUT_DIR   WORK_DIR is the one given to build.sh.
# Each run starts its own node and wallet with new throwaway keys, in a network
# namespace that has only the loopback interface.
set -euo pipefail

harness_url=https://github.com/zcash/integration-tests.git
harness=799f127292919f0d7a7ff940a9cb5219d32b2809 # merge of integration-tests#193
harness_base=054f21c33ed7c935248999c54b084451c314b5d5
official=qa/rpc-tests/wallet_ironwood_crosspool.py

here=$(cd "$(dirname "$0")" && pwd)
reference=$(realpath "$here/../../evidence/wallet-qa")
work=$(realpath "${1:?usage: run.sh WORK_DIR OUT_DIR}")
out=$(realpath -m "${2:?usage: run.sh WORK_DIR OUT_DIR}")
[[ $out != "$reference" ]] || { echo "Use a separate output directory" >&2; exit 2; }
mkdir -p "$out/raw" "$out/log"
: > "$out/results.jsonl"
: > "$out/official.tsv"

[[ -d $work/integration-tests/.git ]] || git clone --quiet "$harness_url" "$work/integration-tests"
cd "$work/integration-tests"
git -c advice.detachedHead=false checkout --quiet --detach "$harness"
git diff --quiet HEAD -- || { echo "Modified integration test checkout" >&2; exit 1; }
git show "$harness_base:$official" > "$out/official-before-193.py"
cp "$official" "$out/official-after-193.py"

# What really runs. There is no separate indexer: zallet-zebra reads the node's state.
for program in node/zebrad before/zallet before/zallet-zebra after/zallet after/zallet-zebra; do
  version=$("$work/bin/$program" --version)
  checksum=$(sha256sum "$work/bin/$program" | cut -d' ' -f1)
  printf '%s\t%s\t%s\n' "$program" "$version" "$checksum"
done > "$out/programs.tsv"

# The harness finds its configuration relative to the current directory.
harness_run() { # WALLET LOG SCRIPT ARGS...
  local wallet=$1 log=$2
  shift 2
  ZALLET_BACKEND=zebra ZEBRAD="$work/bin/node/zebrad" ZALLET="$work/bin/$wallet/zallet" \
    PYTHONPATH="$PWD/qa/rpc-tests" PYTHONDONTWRITEBYTECODE=1 \
    unshare --user --map-root-user --net bash -c 'ip link set lo up && exec python3 "$@"' _ "$@" \
    > "$log" 2>&1
}

for wallet in before after; do
  for version in before-193 after-193; do
    status=0
    harness_run "$wallet" "$out/log/$wallet-official-$version.log" "$out/official-$version.py" || status=$?
    printf '%s\t%s\t%s\t%s\n' "$wallet" "$version" "$status" \
      "$(grep -E '^(All Ironwood|JSONRPC error|Assertion failed|Unexpected exception)' \
        "$out/log/$wallet-official-$version.log" | head -1)" | tee -a "$out/official.tsv"
  done
  for run in short:orchard short:sapling short:sapling,orchard funded:orchard funded:sapling; do
    name=$wallet-${run//[:,]/-}
    harness_run "$wallet" "$out/log/$name.log" "$here/source_policy.py" \
      --amount "${run%%:*}" --source "${run#*:}" --wallet "$wallet" \
      --record "$out/results.jsonl" --raw "$out/raw/$name.json" ||
      { echo "FAILED  $name, see $out/log/$name.log"; exit 1; }
    tail -1 "$out/results.jsonl"
  done
done

# One official test fails by design. Require its precise diagnostic and all
# ten recorded outcomes, including the successful controls after both refusals.
diff -u "$reference/official.tsv" "$out/official.tsv"
diff -u "$reference/results.jsonl" "$out/results.jsonl"
