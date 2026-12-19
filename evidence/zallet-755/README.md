# Where did Zallet's source selection change?

[Zallet issue #755](https://github.com/zcash/zallet/issues/755) and [PR #756](https://github.com/zcash/zallet/pull/756) document a historical change. We took one synthetic payment and asked Git to locate the first revision that respects its source. Each probe runs the ZBench C++20 checker against the real SDK. **The payment succeeds on both sides. The input changes from Ironwood #4 to the requested Sapling #1.**

| Search | Candidate commits | Intermediate tests | First revision with the corrected choice |
| --- | ---: | ---: | --- |
| Full graph | 100 | 7 | [7a5defe · code change](https://github.com/zcash/zallet/commit/7a5defe7210115e1ea1833189add725993a48e19) |
| First parents | 34 | 5 | [09ba188 · merge into the main line](https://github.com/zcash/zallet/commit/09ba1889368188bae553a306784dfe088ea53506) |

Both searches start by testing the endpoints. They finish by testing the [parent](https://github.com/zcash/zallet/commit/102151d7febb0354e0fbed4c85e66fb7cdccd4f0) and the result again. The table counts only the intermediate choices made by Git. A separate exhaustive run on [the same range](https://github.com/zcash/zallet/compare/a7d1bde31f146a303eb773e7285e48cbcd38d04f...f904040613d6b2c3f24ab58cfef1b555bf68e918) measured 59 earlier-behavior results and 41 corrected results. The 41 match the patch and its descendants in the range. The lower bound is excluded from those 100 candidates. See [trace.json](trace.json) for every revision, probe order and source digest. Different Git versions can pick different midpoints.

## Reproduce on Linux or WSL

Use Git 2.29+ and the [standard build](../../README.md#4-installation). Run from the ZBench root. Cargo builds the two temporary modules offline using the project's Rust toolchain and lockfile. Fetch any optional dependencies once if your cache is empty.

```bash
(cd adapters/zcash && cargo fetch --locked --target "$(rustc -vV | sed -n 's/^host: //p')")
python3 tools/zallet/replay.py --verify-all --out out/zallet-755
diff -r evidence/zallet-755/reports out/zallet-755/reports
```

By default the tool clones [Zallet](https://github.com/zcash/zallet) into a temporary directory. To keep the entire run offline, give it an existing complete clone with `--repo /path/to/zallet`. It creates a private bare copy and runs `git bisect --no-checkout` there. No branches, working files or bisect state in the original checkout are changed. Omit `--verify-all` for just the two searches, boundary checks and report comparison. Choose a new output directory for every run. Exit 0 confirms the expected before and after evidence. Missing tools, unreviewed source, an incomplete comparison or a mismatch stop the replay with exit 2.

## Ten recorded SDK reports

Before uses the common parent. After uses the merge. Every case includes a separate reference plan that retains the user's original rule. Open files from the same row in [ZBench.html](../../report/ZBench.html) with **Open JSON** and **Compare JSON**.

| Synthetic input | Before | After |
| --- | --- | --- |
| [Ten notes](../../cases/fuzz-42-55/report.json), Sapling sender | [#4 selected, 10,000 zat fee](reports/ten-before.json) | [#1 selected, 20,000 zat fee](reports/ten-after.json) |
| [Reduced replay](../../cases/fuzz-42-55/small.json), same payment | [#4 still selected](reports/small-before.json) | [#1 selected](reports/small-after.json) |
| [Restricted source](../../cases/zallet-755/restricted.json), Orchard receiver | [Plan also selects Sapling #2](reports/restricted-before.json) | [Correct refusal](reports/restricted-after.json) |
| [Both receivers](../../cases/zallet-755/both.json), same balance | [Allowed plan](reports/both-before.json) | [Allowed plan](reports/both-after.json) |
| [Funded control](../../cases/funded.json), Orchard receiver | [Allowed inputs, policy drift](reports/funded-before.json) | [Allowed inputs, no drift](reports/funded-after.json) |

The reducer produces the two-note case afresh from the ten-note input. Its output must match the saved input before both adapters replay it. The other three scenarios test refusal, permitted mixing and a funded payment. A drift warning alone does not count as a forbidden input.

## What the experiment isolates

[The runner](../../tools/zallet/replay.py) reads the exact bytes of `spend_policy_for` from `zallet-core/src/components/json_rpc/payments.rs` at each revision. It admits two reviewed SHA-256 digests and compiles each distinct function once in a disposable Rust crate. It never loads another project's build scripts. The function source stays in that temporary directory. The original source is available under Zallet's [MIT](https://github.com/zcash/zallet/blob/09ba1889368188bae553a306784dfe088ea53506/LICENSE-MIT) or [Apache 2.0](https://github.com/zcash/zallet/blob/09ba1889368188bae553a306784dfe088ea53506/LICENSE-APACHE) license.

Only binaries are reused. The runner calls `zbench check` for every probe with `respect` on both sides. The [fixture](../../tools/zallet/policy.rs) constructs a synthetic unified address independently of the expected pool list. The Orchard receiver covers Orchard and Ironwood, and these test balances contain no Orchard notes. The exact two-note SDK response, case, verdict and findings must match one of the two checked-in reference reports, with only the live/recorded label normalized. Git receives the outcome of that comparison. The function digest does not determine the verdict.

All runs keep `zcash_client_backend` 0.25.0 constant. This tests one historical function with the same planner, synthetic notes and addresses. It does not run the historical wallet, its RPC layer or its full dependency graph. The [10,000-case measurements](../weekend/) are a separate, deliberately simulated caller change. No findings here establish a new issue in a deployed wallet.
