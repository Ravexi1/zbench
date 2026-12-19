# Test a wallet pull request

For a wallet that already has the build hook below, add one step to a Linux `pull_request` job with `contents: read`.

```yaml
- uses: Ravexi1/zbench@4a8534b8e4019d8e64b712318c178914c9ca3d86
```

[Copy the complete workflow](zbench.yml). This GitHub composite action builds the pinned ZBench C++20 checker, checks out the exact base and proposed merge in separate directories, and builds one adapter from each. Both receive `respect`. The consuming project controls its builds and runner settings.

## Set up the wallet once

1. Implement the [v1 JSON contract](../../docs/CONTRACT.md). Plan a synthetic request locally, print the response and exit. Use a standalone adapter, without connecting a wallet service.
2. Add `ci/build-zbench-adapter.sh` on your base branch. The action calls it with Bash in the root of each checkout. It receives an absolute destination path as its only argument and must install a self-contained executable there. Adapt [this hook](build-zbench-adapter.sh) to your build.
3. Enable the [workflow](zbench.yml). The default mode needs the `pull_request` event, a Linux runner with Git, CMake ≥3.20, a C++20 compiler and the wallet's build tools. Use an isolated, disposable runner with read-only permissions and no secrets. Both hooks run code from their own checkout. The action rejects `pull_request_target`. Checkout credentials are not persisted.

## Already built both adapters?

Supply two absolute paths or paths relative to `GITHUB_WORKSPACE`. This skips both checkouts and hooks. It also works in a Linux push job.

```yaml
- id: policy
  uses: Ravexi1/zbench@4a8534b8e4019d8e64b712318c178914c9ca3d86
  with:
    baseline-adapter: build/base/adapter
    candidate-adapter: build/next/adapter
```

The [gate](check.sh) stops on the first failed check. It compares the restricted source, both receivers, a funded payment and the two-note reproduction, then runs 100 synthetic cases with seed 42. It adds a job summary. Read `steps.policy.outputs.verdict`, `exit-code` and `report-dir` in a later step with `if: always()`. Reports exist only for completed checks on that runner. No files are uploaded by the action.

| Verdict | Exit code | Meaning |
| --- | ---: | --- |
| `pass` | 0 | The four reference cases and 100 generated cases passed. |
| `fail` | 1 | At least one side violated the policy, possibly already on the base commit. Inspect the first failing report and its `new_regression` field. |
| `incomplete` | 2 | A setup, build or protocol error prevented a valid result. |

Both failure modes block the job. A policy difference alone is a drift warning. Inspect selected inputs before calling a plan a violation.

## Try it locally

From a built ZBench checkout, use a fresh output path for each command.

```bash
export ZBENCH_SDK="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
demo=$(mktemp -d)
bash examples/github-actions/check.sh build/zbench "$ZBENCH_SDK" "$ZBENCH_SDK" "$demo/pass"
bash examples/github-actions/check.sh build/zbench "$ZBENCH_SDK" examples/legacy-policy "$demo/fail"
```

The second call intentionally exits 1. Open `$demo/fail/restricted.json` in the offline viewer. Run `bash tests/sdk/action.sh "$ZBENCH_SDK"` for the shell integration suite with fixture checkouts, including a missing executable and a build hook that exits 1.
