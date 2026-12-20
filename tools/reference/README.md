# Can a different input selection still be correct?

A sender allows only Sapling and pays 1 ZEC to an Ironwood recipient. Notes 1, 2 and 3 are each worth 0.60 ZEC. Note 1 is Ironwood. Notes 2 and 3 are Sapling. A fee check, a balance check and a count of the inputs all agree for the two proposals below.

| Historical Zallet policy | Selected IDs | Fee in zat | Change in zat | Result |
| --- | --- | ---: | ---: | --- |
| [102151d](../../cases/reference/before.json) | 2, 1 | 20,000 | 19,980,000 | Note 1 is excluded |
| [09ba188](../../cases/reference/after.json) | 2, 3 | 20,000 | 19,980,000 | Both inputs are allowed |

[Download the page](../../docs/ZBench-Replay.html) using **Download raw file** and open it offline. Reveal the inputs, then allow both pools. All three pairs now work. The model also admits all three notes together, with more change. The page marks the actual SDK choices and exports the case, both reports and the feasible sets. The [standard viewer](../../report/ZBench.html) can compare reports A and B.

## Run the reference model

Use the [build instructions](../../README.md#4-installation) and run commands from the repository root. Enumeration and recorded comparisons require only the C++ build.

```bash
build/zbench reference cases/reference/case.json --out out/sets.json
build/zbench reference cases/reference/case.json cases/reference/before.json
build/zbench reference cases/reference/case.json cases/reference/after.json
```

The first command enumerates all allowed nonempty subsets in ascending ID mask order. It exits 0 even if the result is empty. A `minimal` set has no feasible proper subset. Its fee need not be the lowest. A different order of the same notes gives the same sets.

With a report, supply the exact original case including its wire order. Only the candidate of a direct v1 SDK check (`<case id>-b`) is evaluated. The recorded verdict, baseline and analysis do not decide the outcome. The separate `zbench.reference.v1` output leaves the original v1 report untouched.

| Exit | Meaning |
| --- | --- |
| 0 | Enumeration completed, or the selected IDs, fee and change match a feasible set |
| 1 | An otherwise balanced proposal within the model selects an excluded note |
| 2 | Invalid input, missing plan, unsupported SDK or a proposal outside the model |

A change to the effective permissions sets `policy_drift`, even if every input was allowed. The checker treats refusals as incomplete for general cases. As the [independent SDK review](https://github.com/Ravexi1/zbench/pull/25#pullrequestreview-6430057013) found, the selector can refuse a payment involving small notes even when a subset covers the payment and fee under this model. The controlled matrix below measures refusal separately.

### Explicit assumptions

- One synthetic v1 request in `nu63-main-3500000` with 1 to 10 notes, at most 1,023 nonempty subsets, an Ironwood recipient and zero or one Ironwood change output.
- For `s` Sapling and `i` Ironwood inputs, price the subset at `5,000 × (max(2, i) + (s > 0 ? max(2, s) : 0))` zat. This assumes the padded bundles of this single-recipient setup. The [adapter tests](../../adapters/zcash/src/plan.rs) can inspect actual SDK padding, which v1 omits.
- The residual must be zero or at least 5,000 zat. At zero the SDK may report an empty array or one zero-valued Ironwood output. Values are integer zatoshis.
- The model assumes available synthetic notes. It omits other change strategies, full transaction limits, spendability checks and proofs. A feasible subset is an arithmetic witness under these assumptions. It does not guarantee the wallet will choose it.

[The selector design discussion](https://github.com/zcash/librustzcash/issues/3778) motivated separating feasibility from a particular greedy choice. This experiment covers a small subset of the design space.

## Compare with the Rust SDK

Use new output directories on each run. Omit `--adapter` to export only. The adapter reads the requests directly as JSON Lines, independently of the C++ v1 report checker.

```bash
adapter="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
python3 tools/reference/matrix.py --out out/respect --adapter "$adapter"
python3 tools/reference/matrix.py --out out/drop --adapter "$adapter" --profile drop-setting
```

| Run | Matching plans | Matching refusals | Forbidden sources | Permission drift alone | Exit |
| --- | ---: | ---: | ---: | ---: | ---: |
| SDK 0.25.0, `respect` | 146 | 195 | 0 | 0 | 0 |
| Simulated `drop-setting` | 139 | 195 | 4 | 3 | 1 |

The two runs share 341 cases. Each case has one expected set of possible answers. Any member can match. The second run intentionally returns 1. It exercises the checker against a caller that loses the setting.

- **325 boundaries** cover all 65 compositions of one to ten inputs across two pools, with residuals of −1, 0, 1, 4,999 and 5,000 zat. Each note holds 30 million zat. Removing even one leaves too little for the payment. This construction isolates the fee and change thresholds.
- **12 order tests** use six ID permutations and two policies. The equal Sapling values leave only three distinct positions for Ironwood.
- **4 restricted inventories** offer just the notes of each minimal set in the two initial policies. The real SDK must plan with each of the offered pairs.

Inspect `cases/*.json`, `requests.jsonl`, `expected.jsonl` and, when running an adapter, `responses.jsonl` and `differences.jsonl`. Each difference contains the request, model, actual response and a reason. A disagreement calls for review of both the model and the adapter.

## Reproduce the historical comparison

```bash
python3 tools/reference/verify.py
python3 tools/reference/render.py --check
```

The Python verifier checks all 24 stored reports without building anything. The renderer also runs the C++ CLI over all reports and checks the standalone page byte for byte. To regenerate the page after editing [the template](replay.html.in), omit `--check`.

To regenerate the raw proposals, first build the locked adapter and obtain a complete upstream [Zallet](https://github.com/zcash/zallet) checkout as in the [history replay](../../evidence/zallet-755/). The following runs the pinned historical `spend_policy_for` functions on SDK 0.25.0 and synthetic inputs.

```bash
python3 tools/reference/equal_plans.py --repo /path/to/zallet --out out/recreated.json
cmp cases/reference/plans.json out/recreated.json
```

The [recording](../../cases/reference/plans.json) identifies the original ZBench capture build `2170848` and upstream source digests. With Sapling alone the forbidden count moves from 4/6 to 0/6. With both pools allowed it stays at 0/6. The [separate full-wallet experiment](../../evidence/wallet-qa/) used different inputs on regtest.

## Reproduce the separate 20,000 checks

```bash
python3 tools/reference/count_plans.py > out/recount.json
cmp cases/reference/counts.json out/recount.json
```

In the [seed 42 simulation](../../evidence/weekend/), 3,469 of the 4,320 violations changed a refusal into a proposal. Both builds proposed the requested payment in 851 cases. Of those, 637 requested one zatoshi. The candidate was cheaper in 425, more expensive in 398 and equal in 28. Of those 28, 16 also matched on input count and zero matched on change. The equal-totals case above was constructed separately. Restoring the setting produced zero violations on the same 10,000 requests. These counts describe synthetic data only.
