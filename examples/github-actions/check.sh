#!/usr/bin/env bash
# Usage: bash check.sh ZBENCH BASE_ADAPTER PR_ADAPTER NEW_OUTPUT_DIRECTORY
set -euo pipefail
if [[ $# != 4 ]]; then
  echo 'Expected zbench, base adapter, PR adapter and a new output directory.' >&2
  exit 2
fi
root=$(cd "$(dirname "$0")/../.." && pwd)
bin=$1
pair=(--baseline-adapter "$2" --candidate-adapter "$3")
out=$4
mkdir -- "$out" || exit 2

# Start with a known regression and two positive controls. Preserve the
# original failing exit code. A failed run must never look like a green build.
for item in zallet-755/restricted zallet-755/both funded fuzz-42-55/small; do
  echo "Testing $item"
  "$bin" check "$root/cases/$item.json" "${pair[@]}" --reduce --out "$out/${item##*/}.json"
done
"$bin" fuzz "${pair[@]}" --cases 100 --seed 42 --threads 2 \
  --out "$out/batch.json" --artifacts "$out/runs"
