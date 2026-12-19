#!/usr/bin/env bash
set -euo pipefail

die() { echo "::error::$1" >&2; exit 2; }
[[ $RUNNER_OS == Linux ]] || die 'Use a Linux runner.'
[[ $GITHUB_EVENT_NAME != pull_request_target ]] || die 'Use pull_request with read-only permissions.'
if [[ -n $BASE_ADAPTER && -n $PR_ADAPTER ]]; then
  build=false
elif [[ -n $BASE_ADAPTER || -n $PR_ADAPTER ]]; then
  die 'Provide both adapter paths or omit both.'
else
  [[ $GITHUB_EVENT_NAME == pull_request ]] || die 'Automatic builds need a pull_request event.'
  build=true
fi

work=$(mktemp -d "$GITHUB_WORKSPACE/.zbench.XXXXXXXX")
{
  echo "build=$build"
  echo "directory=$(basename "$work")"
} >> "$GITHUB_OUTPUT"
