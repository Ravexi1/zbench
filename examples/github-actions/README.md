# Test a wallet PR against its base

1. Implement the [v1 JSON adapter](../../docs/CONTRACT.md) in your wallet. It must plan a synthetic request locally, print exactly one response and exit. A wallet daemon or a GUI cannot be used directly.
2. Put a build hook at `ci/build-zbench-adapter.sh` in your base branch before enabling the workflow. The [example hook](build-zbench-adapter.sh) works with the layout of this repository. Adapt the build command and executable path to your wallet. The hook receives an absolute destination path and must install a self-contained executable there.
3. Copy [zbench.yml](zbench.yml) into `.github/workflows/` in the wallet repository. It pins the checker and compares the base commit to GitHub's proposed merge on a hosted Linux runner. Both builds receive `respect`. Keep the workflow on `pull_request` with read-only permissions, without secrets or access to wallets. Only run trusted adapters locally.

[check.sh](check.sh) checks the restricted and mixed-receiver cases, a funded control and the two-note reproduction. It then replays seed 42 on 100 cases. The first failing check stops the job. Exit 1 means a confirmed failure on at least one side, including a failure already on the base branch. An incomplete comparison or unavailable executable returns 2. Both block the job. A policy difference alone is reported as drift. Inspect selected inputs before calling it a forbidden spend.

## Try it locally

Run in a built ZBench checkout. Supply a fresh output directory on each run.

```bash
export ZBENCH_SDK="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
demo=$(mktemp -d)
bash examples/github-actions/check.sh build/zbench "$ZBENCH_SDK" "$ZBENCH_SDK" "$demo/pass"
bash examples/github-actions/check.sh build/zbench "$ZBENCH_SDK" examples/legacy-policy "$demo/fail"
```

The second command intentionally fails with exit 1. Open `$demo/fail/restricted.json` in the offline viewer. On GitHub these files live only on the ephemeral runner. This example has no upload step, services or external API keys. Budget and runner settings belong to the consuming repository. The workflow is a template and is inactive in ZBench itself.
