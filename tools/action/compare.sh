#!/usr/bin/env bash
set -euo pipefail
cd "$GITHUB_WORKSPACE"
work="$GITHUB_WORKSPACE/$WORK_DIR"
root=$GITHUB_ACTION_PATH
reports="$work/reports"
code=2
verdict=incomplete
stage='building the C++ checker'

# Keep setup errors distinct from a policy failure, including a build hook that exits 1.
finish() {
  trap - EXIT
  {
    echo "verdict=$verdict"
    echo "exit-code=$code"
    echo "report-dir=$reports"
  } >> "$GITHUB_OUTPUT"
  {
    echo "### ZBench · $verdict"
    echo
    case $code in
      0) echo 'Four reference cases and 100 synthetic cases passed on both builds.' ;;
      1) echo 'A policy check failed. Inspect the first failing report to identify which build failed.' ;;
      2) echo "The comparison stopped while $stage. Check the build and adapter logs." ;;
    esac
    echo
    echo 'Synthetic planning only. Reports stay on this runner.'
  } >> "$GITHUB_STEP_SUMMARY"
  exit "$code"
}
trap finish EXIT

cmake -S "$root" -B "$work/engine" -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF
cmake --build "$work/engine" --parallel 2 --target zbench
if [[ $BUILD_ADAPTERS == true ]]; then
  stage='building the base adapter'
  (cd "$work/base" && bash ci/build-zbench-adapter.sh "$work/base-adapter")
  stage='building the proposed adapter'
  (cd "$work/proposed" && bash ci/build-zbench-adapter.sh "$work/pr-adapter")
  BASE_ADAPTER="$work/base-adapter"
  PR_ADAPTER="$work/pr-adapter"
fi

stage='locating both executables'
for adapter in "$BASE_ADAPTER" "$PR_ADAPTER"; do
  if [[ ! -f $adapter || ! -x $adapter ]]; then
    echo 'Missing or non-executable adapter.' >&2
    exit 2
  fi
done
stage='checking wallet plans'
status=0
bash "$root/examples/github-actions/check.sh" "$work/engine/zbench" \
  "$(realpath -- "$BASE_ADAPTER")" "$(realpath -- "$PR_ADAPTER")" "$reports" || status=$?
case $status in
  0) code=0; verdict=pass ;;
  1) code=1; verdict=fail ;;
  *) code=2; verdict=incomplete ;;
esac
