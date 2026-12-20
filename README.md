# ZBench

**Same payment. Same fee. Same change.**<br>
Only one plan respects your privacy settings. Can you tell which one?

[![The sender allows only Sapling inputs. Both plans pay 1 ZEC to Ironwood from two inputs, charge 0.0002 ZEC and return 0.1998 ZEC. Open the demo to reveal the inputs.](assets/equal-totals.svg)](https://ravexi1.github.io/zbench/ZBench-Replay.html)

[**Reveal the inputs in the interactive demo →**](https://ravexi1.github.io/zbench/ZBench-Replay.html) · [Download the offline replay](https://github.com/Ravexi1/zbench/raw/main/docs/ZBench-Replay.html) · [Project site](https://ravexi1.github.io/zbench/) · [Build from source](#4-installation)

**Regression tests for Zcash wallets.** ZBench checks which shielded funds a wallet would spend before you ship a change.

[![CI on main](https://github.com/Ravexi1/zbench/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Ravexi1/zbench/actions/workflows/ci.yml?query=branch%3Amain) &nbsp; Zcash Build Weekend Kazakhstan · **VI — Developer Tools & Infrastructure** · [MIT](LICENSE)

## 1. Team

| Member | Responsibility |
| --- | --- |
| [Artur · Ravexi1](https://github.com/Ravexi1) | C++20 engine, CLI, case reduction, Git history search and GitHub Action |
| [Saveliy · TALANTPMS](https://github.com/TALANTPMS) | Interactive report, offline export, bilingual site and video demo |
| [Arman · ArmanDev89](https://github.com/ArmanDev89) | Rust SDK adapter, reference results, CI and full-wallet testing |

## 2. Project Description

A wallet can lose a spending restriction between its interface and its payment planner. The SDK can then produce a valid proposal that breaks the user's rule. A test that checks only whether the payment succeeded will miss it.

ZBench gives two builds the same synthetic balance and payment request. It keeps the original rule separately, checks the inputs each build chose and reduces a failure to a small test a developer can attach to a pull request.

### Which inputs funded the payment?

In the [opening demo](https://ravexi1.github.io/zbench/ZBench-Replay.html), the sender allows only Sapling funds. Both plans pay **1 ZEC** to Ironwood, charge **0.0002 ZEC** and return **0.1998 ZEC** in change.

Plan A spends **0.60 ZEC** from Ironwood, which the sender excluded. Plan B uses two Sapling inputs. Select **Allow both pools** and the same two plans pass. Switch back to **Sapling only** and try a different note order.

[All 24 comparisons](cases/reference/plans.json) use two historical versions of Zallet’s policy function and the same SDK. With only Sapling allowed, the earlier function selected an excluded input in **4 of 6** orders. The fixed function did so in **0 of 6**. [Reproduce the experiment](tools/reference/) or check the [original case](cases/reference/case.json) with the C++ model below.

### Would you approve a 50% fee cut?

In a separate simulation, a caller drops the sender’s restriction. The fee falls from **20,000 to 10,000 zat** because the wallet selects an excluded Ironwood input.

[![Case 55. Both plans pay 19,837,935 zat. Ironwood note 4 costs 10,000 zat in fees and violates the Sapling-only rule. Sapling note 1 costs 20,000 zat and passes.](assets/case-55.svg)](https://ravexi1.github.io/zbench/ZBench.html)

[**Try case 55**](https://ravexi1.github.io/zbench/ZBench.html) · [Download the offline demo](https://github.com/Ravexi1/zbench/raw/main/report/ZBench.html)

Open **Hidden input**, switch from **Original** to **Reduced**, then select **After fix**. [Case 55](cases/fuzz-42-55/report.json) started with ten shielded notes. Just [two notes](cases/fuzz-42-55/small.json) reproduce the [same failure](cases/fuzz-42-55/replay.json). Export `small.json` from the demo to run the same test in the [CLI](#5-running-the-project) or [a pull request](examples/github-actions/).

### From a test case to a working wallet

[Zallet #755](https://github.com/zcash/zallet/issues/755) documents a historical example. We checked [the upstream fix](https://github.com/zcash/zallet/pull/756) two ways.

| Experiment | Result |
| --- | --- |
| [Replay the original policy function](evidence/zallet-755/) on a fixed SDK | Seven intermediate probes located the patch `7a5defe` among 100 revisions. Five more located the merge `09ba188` on the main line. A [full sweep](evidence/zallet-755/trace.json) confirmed the boundary. |
| [Run two complete Zallet builds](evidence/wallet-qa/) with Zebra on a private regtest network | For a 1 ZEC payment from a Sapling-only source, `102151d` spent Ironwood. The fixed build `09ba188` spent Sapling. Both payments succeeded. [Five cases per build](evidence/wallet-qa/results.jsonl) also cover refusals and allowed mixing. |

## 3. Zcash Integration

A **note** holds shielded value in a pool. The sender can restrict which pools fund a payment even when the recipient uses a different pool. In case 55 the recipient uses Ironwood and the sender allows only Sapling inputs.

1. The [Rust adapter](adapters/zcash/src/plan.rs) supplies synthetic notes to `zcash_client_backend` 0.25.0 from [librustzcash](https://github.com/zcash/librustzcash). It uses `FixedNotes`, `GreedyInputSelector` and `SpendPolicy` to get a proposal.
2. The [C++ checker](core/check.cpp) looks up each selected note in the original request. It checks the source restriction and verifies that inputs cover the payment, fee and change exactly.
3. The [reducer](core/reduce.cpp) removes notes and reruns the comparison. The [offline viewer](report/ZBench.html) lets a reviewer inspect the plans and export the reduced case.

**Privacy.** The CLI stops at planning. It needs no keys, personal addresses or node. The offline viewer reads files locally. Anyone with a report or CI log can see the values it contains, so use synthetic data only. [Isolation tests](tests/sdk/isolation.rs) check the bundled adapter's observed I/O and common networking imports on Linux.

The separate full-wallet experiment signed and mined transactions on an isolated test chain with disposable keys and valueless coins.

## 4. Installation

The [browser demo](https://ravexi1.github.io/zbench/ZBench.html) needs no setup. For the CLI, use Linux or WSL with Bash, Git 2.29+, a C++20 compiler, CMake 3.20+, Python 3.9+ and [rustup](https://rustup.rs/). The viewer tests also use [Node.js](https://nodejs.org/) 24. No npm packages are required.

Run these commands in one shell. The first build needs internet access to fetch uncached dependencies.

```bash
git clone https://github.com/Ravexi1/zbench.git
cd zbench
(cd adapters/zcash && cargo build --locked --release)
adapter="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DZBENCH_TEST_ADAPTER="$adapter"
cmake --build build --parallel 3
```

Rust uses [1.100.1](adapters/zcash/rust-toolchain.toml) and [Cargo.lock](adapters/zcash/Cargo.lock). Leave `CARGO_TARGET_DIR` unset or use an absolute path. CMake uses a local nlohmann/json 3.11+ or downloads 3.12.0 and verifies its checksum.

<details>
<summary>Run a recorded comparison with C++ only</summary>

Use a fresh build directory. This path skips Rust and the live SDK tests. The recorded candidate violates the rule, so `inspect` exits with code 1.

```bash
cmake -S . -B build-core -DCMAKE_BUILD_TYPE=Release
cmake --build build-core --parallel 3
mkdir -p out
build-core/zbench inspect cases/pool-001.json cases/recorded/before.json cases/recorded/after.json --out out/recorded.json
```

</details>

## 5. Running the Project

### Check a choice against every feasible input set

The [bounded C++ model](tools/reference/) enumerates subsets of up to ten synthetic notes. The first command lists one feasible pair, notes 2 and 3. The next two commands check the saved SDK choices independently of the reports’ verdicts. Expect exits 0, 1 and 0 in order.

```bash
build/zbench reference cases/reference/case.json
build/zbench reference cases/reference/case.json cases/reference/before.json
build/zbench reference cases/reference/case.json cases/reference/after.json
```

For an SDK integration, [export 341 test cases](tools/reference/#compare-with-the-rust-sdk). The baseline adapter and the C++ model agreed on 146 proposals and 195 refusals. An [independent Rust test](tests/sdk/reference.rs) checks the SDK’s padded action counts, fees, change and note IDs directly. The simulated loss of the restriction exposed four forbidden selections and three changes in permissions alone.

### Reproduce case 55

From the repository root, compare the SDK adapter with a [demo caller](examples/legacy-policy) that deliberately drops the restriction. Both receive the same request. **Expect exit 1** with `FORBIDDEN_SOURCE` for Ironwood note 4.

```bash
mkdir -p out
export ZBENCH_SDK="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
build/zbench check cases/fuzz-42-55/small.json \
  --baseline-adapter "$ZBENCH_SDK" --candidate-adapter ./examples/legacy-policy \
  --out out/before.json
```

Restore the setting by using the unmodified adapter on both sides. **Expect exit 0** with Sapling note 1.

```bash
build/zbench check cases/fuzz-42-55/small.json \
  --baseline-adapter "$ZBENCH_SDK" --candidate-adapter "$ZBENCH_SDK" \
  --out out/after.json
```

In the [viewer](https://ravexi1.github.io/zbench/ZBench.html), use **Open JSON** for `out/before.json` and **Compare JSON** for `out/after.json`. The following simulation generates the ten-note case and reduces it to two. It uses the single adapter's default `drop-setting` candidate and intentionally exits 1.

```bash
build/zbench fuzz --seed 42 --start 55 --cases 1 --out out/seed55.json
```

| Exit | Meaning |
| --- | --- |
| `0` | The comparison passed. Refusing a payment can be correct when permitted funds are insufficient. |
| `1` | A rule failed. Check `analysis.new_regression` to see whether the candidate introduced it. |
| `2` | The check could not finish reliably, for example because an adapter timed out or returned invalid data. |

### Check a wallet pull request

Replace the two executables above with trusted adapters for your base and candidate builds. With two adapter paths, both use `respect` by default. Each must speak the [v1 JSON protocol](docs/CONTRACT.md) (reference in Russian).

For GitHub Actions, add the [adapter build hook](examples/github-actions/) to the wallet project and copy the [workflow](examples/github-actions/zbench.yml). The [action](action.yml) builds one adapter from each revision and compares their proposals. Run it on a disposable Linux runner with read-only permissions and no secrets because the proposed build executes code from the pull request.

## 6. Testing

Run from the root after the full build. On Debian 13 with GCC 14, CMake 3.31, Python 3.12 and Node 24, expect **7 CTest suites, 22 viewer tests and 18 Rust tests** to pass. The [demo script](tests/sdk/demo.sh) checks five outcomes and compares the regenerated offline viewer byte for byte.

```bash
adapter="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
ctest --test-dir build --output-on-failure --no-tests=error
node --test tests/report/report.test.cjs tests/core/viewer.test.cjs
(cd adapters/zcash && cargo test --locked --release)
bash tests/sdk/demo.sh build/zbench "$adapter"
```

[CLI tests](tests/core/cli.py) cover timeouts, malformed responses and unstable replays. [Viewer tests](tests/report/report.test.cjs) reject missing note IDs and reports that hide a forbidden input. To see a correct refusal, open **Zallet #755 → After fix** in the demo. Only 0.60 ZEC of 1.10 ZEC is eligible for a 1 ZEC payment. Under **Positive control**, both pools are allowed and the plan succeeds.

### Verify the results

```bash
python3 tools/verify_batch.py build/zbench "$adapter"
```

The [two runs](evidence/weekend/) use the same SDK build and the same 10,000 synthetic scenarios with seed 42. Only the caller setting changes.

| Candidate | Passed | Forbidden input | Incomplete |
| --- | ---: | ---: | ---: |
| [Drops the restriction](evidence/weekend/drop-setting.json) | 5,680 | 4,320 | 0 |
| [Keeps the restriction](evidence/weekend/respect.json) | 10,000 | 0 | 0 |

The 4,320 violations measure the deliberately injected caller error on this dataset. Real-world frequency is unknown.

For independent checks, [repeat the history search](evidence/zallet-755/#reproduce-on-linux-or-wsl) or [inspect the full-wallet recordings](evidence/wallet-qa/). CI validates the recordings offline. Running Zallet and Zebra is a separate experiment.

## 7. Project Limitations

- The prototype covers a single recipient and synthetic Sapling and Ironwood inputs. It relies on adapters reporting their selections faithfully.
- The reference model assumes one Ironwood recipient, at most one Ironwood change output and a fixed fee policy. It checks membership in a bounded set. It cannot establish spendability, optimality or completeness of a wallet selector.
- The [ZIP 317 test](evidence/weekend/#zip-317-at-the-sdk-boundary) checks fee arithmetic on three SDK proposals using padded action counts. The v1 JSON omits padding, so standalone reports keep `fee_check: unverified`.
- A passing result covers the supplied scenarios. It cannot certify anonymity or establish how a current production wallet behaves.

### Project history and credits

**Before Build Weekend** we designed the cases, built the C++20 CLI and reducer, connected the [first SDK experiment](evidence/c1/) and made the initial viewer and CI checks. **During the event** we added two-build comparisons, the reproducible batches, the bilingual demo, the Git history search, the GitHub Action, the full-wallet experiment and the bounded C++ reference model with independent Rust tests.

**AI assistance.** We used ChatGPT for design. Codex generated substantial parts of the C++ engine, CLI, reference model, interactive replay and tests. It also helped with adapter and viewer fixes, history replay, CI and documentation. Claude Code prepared the full-wallet scripts and report and ran the experiment on Arman's machine. We chose the scenarios and reviewed the changes. Arman [checked the model independently](https://github.com/Ravexi1/zbench/pull/25#pullrequestreview-6430057013) against the SDK’s own proposals.

**License.** The original ZBench code is available under the [MIT License](LICENSE). Third-party components retain their own licenses.

**Reuse.** We used the Zcash SDK, historical Zallet code, Zebra and nlohmann/json (MIT). See the [dependency inventory](evidence/weekend/crates.tsv), [source and license credits](evidence/weekend/#dependencies-and-attribution) and [wallet build records](evidence/wallet-qa/builds.tsv). [Xiphos](https://github.com/beriktassuly/xiphos-zcash-prototype) inspired the upstream case study and [ZecGuard](https://github.com/Cry216/For-tournament-Zcash) the portable demo. We wrote our implementation and collected our own results.
