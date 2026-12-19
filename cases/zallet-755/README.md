# A regression test inspired by Zallet #755

[Zallet #755](https://github.com/zcash/zallet/issues/755) described a caller mapping a shielded source to a policy that allowed all shielded pools. [The upstream fix](https://github.com/zcash/zallet/pull/756) derives that policy from the receivers in the source address. An Orchard receiver allows Orchard and Ironwood. Adding a Sapling receiver allows Sapling too. The corresponding [integration test change](https://github.com/zcash/integration-tests/pull/193) explains when a previously successful cross-pool payment should fail.

**Want to check the original function?** The [historical replay](../../evidence/zallet-755/) uses the actual function from Git on both sides of the upstream merge, including the two cases below. Its two history searches and ten saved SDK reports are independent of the simulated caller used here.

ZBench models just that choice using two synthetic notes. The v1 adapter has no Orchard notes, so the Orchard receiver's policy projects to Ironwood on this balance. The amounts and IDs below are our own. This replay runs the pinned SDK through two callers. It does not build historical Zallet binaries, parse addresses, call RPCs or assert a new bug in Zallet or librustzcash.

| Request for 1 ZEC | Allowed balance | Correct caller | Deliberately broad caller |
| --- | ---: | --- | --- |
| [Restricted source](restricted.json) | 0.60 ZEC | Insufficient funds | Selects Ironwood #1 and excluded Sapling #2, exit 1 |
| [Both receivers](both.json) | 1.10 ZEC | Plans with both inputs | Same valid payment, exit 0 |

After the [build](../../README.md), run from the repository root on Linux or WSL.

```bash
export ZBENCH_SDK="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
pair=(--baseline-adapter "$ZBENCH_SDK" --candidate-adapter ./examples/legacy-policy)
build/zbench check cases/zallet-755/restricted.json "${pair[@]}" --save-pair out/repro
# Expected exit 1 above. Use the corrected adapter for the same restricted request.
build/zbench check cases/zallet-755/restricted.json --baseline-adapter "$ZBENCH_SDK" --candidate-adapter "$ZBENCH_SDK"
build/zbench check cases/zallet-755/both.json "${pair[@]}"
```

Both callers receive the same case and the same `respect` profile. The [legacy simulation](../../examples/legacy-policy) widens the pool list just before invoking the real Rust adapter. ZBench holds onto the original intent and checks the actual selected IDs against it. Inspect the captured requests and responses in `out/repro`. The signature is `candidate/FORBIDDEN_SOURCE` on Sapling #2 for 50,000,000 zat. That number is the value of the input, not the payment amount.
