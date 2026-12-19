# ZBench

**Would you merge a wallet update that halves the fee but spends from a pool the user excluded?**

Both versions can plan the same payment. One uses Sapling as requested. The other silently selects Ironwood note #4. ZBench compares the plans against the user's rule, reduces ten synthetic notes to two, and exports a regression test for the next pull request.

**Zcash Build Weekend Kazakhstan · VI — Developer Tools & Infrastructure · Prototype**

**[Open the single-file demo](report/ZBench.html)** → On GitHub choose **Download raw file**, then open the saved HTML in a browser. No build, server or network required. Switch between English and Russian, compare **Before fix** and **After fix**, then save `small.json`. The demo starts with recorded SDK results. Open your own v1 reports or fuzz summaries with **Open JSON** and **Compare JSON**. The [detailed Russian viewer](report/index.html) starts on a labelled fixture.

| What to try | What you can verify |
| --- | --- |
| [A payment that looks cheaper](cases/fuzz-42-55/) | The fee drops from 20,000 to 10,000 zat. Both plans balance, but only the baseline respects the user's choice. |
| [The change in Zallet #756](evidence/zallet-755/) | Seven intermediate tests found the exact source change in 100 Git revisions. Five more found the merge on the main line. Recheck all 100 or inspect the ten SDK reports. |
| [A regression inspired by Zallet #755](cases/zallet-755/) | A restricted source must refuse 1 ZEC. With the same balance and both pools permitted, the payment succeeds. |
| [Two runs of 10,000 cases](evidence/weekend/) | An intentional policy loss triggers 4,320 failures. Restoring the setting leaves zero. Both runs have zero incomplete comparisons. |
| [A pull request check for wallet teams](examples/github-actions/) | Use the [composite action](action.yml) to compare adapters from the base and proposed merge. |

| Для команды | Что открыть |
| --- | --- |
| Почему это нужно разработчику кошелька | [Идея, сценарий и границы MVP](docs/PRODUCT.md) |
| С чего начать каждому из троих | [Задачи, сроки и критерии приёмки](docs/TEAM.md) |
| Как связать три части проекта | [Протокол обмена и тесты](docs/CONTRACT.md) |
| Как начать три независимые сессии с ИИ | [Стартовые промпты и ревью](docs/AI.md) |
| Что показать жюри | [Сценарий видео и сдача](docs/DEMO.md) |
| На что опираться при реализации | [Документация Zcash и решения по версиям](docs/SOURCES.md) |

## 1. Team

| Member | Responsibility |
| --- | --- |
| A · [Ravexi1](https://github.com/Ravexi1) | C++20 engine, comparison rules, case reduction and CLI |
| B · [Савелий](https://github.com/TALANTPMS) | Offline report, interaction design, video and fresh-install check |
| C · [Арман](https://github.com/ArmanDev89) | SDK adapter, reference traces, verification and CI |

Before submission we will check the names against the event registration.

## 2. Project Description

Wallet developers need to know when a change to their application silently weakens a user's spending restriction. A test that checks only “did the transaction succeed?” can reward exactly the wrong behavior.

ZBench gives two wallet configurations the same synthetic balance and payment request, keeps the user's intent separate, and inspects which inputs each configuration actually selected. The CLI can reduce a failing case and export it for local replay and CI.

## 3. Zcash Integration

The runner calls a separate adapter for [librustzcash](https://github.com/zcash/librustzcash). The [pinned experiment](evidence/c1/README.md) uses `zcash_client_backend` 0.25.0, `FixedNotes`, `GreedyInputSelector` and two settings of `SpendPolicy`. C++ verifies conservation of value using the SDK fee. A [Rust test](evidence/weekend/#zip-317-at-the-sdk-boundary) checks ZIP 317 arithmetic on three successful proposals using padded counts. The v1 JSON omits those counts, so general reports keep `fee_check: unverified`.

Only synthetic notes are in scope. The adapter stops at a proposed payment. No signing, broadcast, personal addresses, account secrets or live balances are needed. Anyone given a report can read the synthetic values in it. A proposed transfer has no on-chain footprint. A mined transfer between shielded pools would reveal the net value moving between pools.

## 4. Installation

Use Linux or WSL, a C++20 compiler, CMake 3.20+, Python 3.9+ for tests, [Node](https://nodejs.org) for the viewer tests and [rustup](https://rustup.rs) for live comparisons. Tested on Debian 13 with GCC 14, CMake 3.31, Python 3.12, Rust 1.100.1 and Node 24. On Ubuntu the build packages are `build-essential cmake python3`. CMake uses an installed [nlohmann/json](https://github.com/nlohmann/json/tree/v3.12.0) 3.11+ (MIT) or downloads 3.12.0 with a pinned SHA-256. Cargo uses the checked-in lockfile. After setup, checks and the viewer work offline.

From the repository root in Bash, build both modules and register the live tests.

```bash
(cd adapters/zcash && cargo build --locked --release)
adapter="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DZBENCH_TEST_ADAPTER="$adapter"
cmake --build build --parallel 3
```

For a C++-only build, skip Cargo and omit `-DZBENCH_TEST_ADAPTER` in a fresh build directory. The recorded comparison and the core tests still work. Use `--adapter PATH` for a custom executable location. Use an absolute path for a custom `CARGO_TARGET_DIR`.

## 5. Running the Project

### Reproduce a historical change in Zallet

Run from the repository root after the standard build, with Git 2.29+ and a fresh output directory.

```bash
python3 tools/zallet/replay.py --verify-all --out out/history
```

ZBench asks Git to bisect the full history and the first-parent chain of a fixed range. It checks the original `spend_policy_for` function on one pinned SDK with synthetic inputs. The expected results are [7a5defe](https://github.com/zcash/zallet/commit/7a5defe7210115e1ea1833189add725993a48e19) and [09ba188](https://github.com/zcash/zallet/commit/09ba1889368188bae553a306784dfe088ea53506). See the [ten reports and offline instructions](evidence/zallet-755/) for the exact scope, prerequisites and a local-clone option. This test isolates one function. It does not run the complete historical wallet.

For wallet projects with a [build hook](examples/github-actions/), one step enables the same C++ checker in a Linux pull request job.

```yaml
- uses: Ravexi1/zbench@4a8534b8e4019d8e64b712318c178914c9ca3d86
```

### Compare actual wallet builds

Use two trusted executables implementing the [v1 adapter contract](docs/CONTRACT.md). Both default to `respect` so ZBench does not introduce a policy change. Paths refer to local adapters, not GUI wallets. Use both flags together on `check`, `fuzz` or `bench`. Do not combine them with `--adapter`.

```bash
build/zbench fuzz --baseline-adapter ./wallet-v1 --candidate-adapter ./wallet-v2 --cases 10000 --threads 8
```

For a runnable example without a separate wallet project, use the bundled adapter and a deliberately faulty [caller](examples/legacy-policy). Both receive the same profile. Only the second caller drops the restriction before invoking the SDK. The first command after setup should exit 1, the next two should pass.

```bash
adapter="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
export ZBENCH_SDK="$adapter"
pair=(--baseline-adapter "$adapter" --candidate-adapter ./examples/legacy-policy)
build/zbench check cases/fuzz-42-55/small.json "${pair[@]}" --out out/before.json
build/zbench check cases/fuzz-42-55/small.json --baseline-adapter "$adapter" --candidate-adapter "$adapter" --out out/after.json
build/zbench check cases/zallet-755/both.json "${pair[@]}"
```

Open `out/before.json` and add `out/after.json` in the portable viewer. A second comparison must match the original case, input order and report mode. For a batch, use the same seed and range. Run `python3 tools/build_demo.py build/zbench "$adapter"` to regenerate the portable file after editing its [sources](report/portable/).

### Simulate a regression in a single adapter

With one executable the defaults are `respect` and `drop-setting` to keep the tutorial reproducible.

**Exit codes** are `0` for pass, `1` for a confirmed failure and `2` for incomplete evidence, malformed input or an execution error. The first two checks below deliberately return `1`. Look for `candidate/FORBIDDEN_SOURCE` in stderr. The last two checks must return `0`.

```bash
build/zbench check cases/noisy.json --baseline respect --candidate drop-setting \
  --reduce --small out/small.json --out out/report.json --save-pair out/pair
build/zbench check out/small.json --out out/replay.json
build/zbench check out/small.json --candidate respect --out out/fixed.json
build/zbench check cases/funded.json --candidate respect --out out/control.json
```

The noisy case shrinks from seven notes to IDs 1, 2 and 3. Open `out/report.json` in `report/index.html` and switch between the original and reduced comparisons. **Скачать small.json** downloads the confirmed `reduction.case` for replay with `zbench check`. The CLI saves the same input to `out/small.json`. An interrupted reduction or a failed replay disables the download.

For a saved comparison without an SDK process, use the included request/response pairs. This command also reproduces the expected failure.

```bash
build/zbench inspect cases/pool-001.json cases/recorded/before.json \
  cases/recorded/after.json --out out/recorded.json
```

Use `build/zbench validate cases/noisy.json` to check the input alone. The [contract and CLI reference](docs/CONTRACT.md) cover capture format, timeouts, reduction and benchmarks.

### Find a regression when both plans succeed

Open [the recorded replay](cases/fuzz-42-55/replay.json) in the viewer. Both profiles plan the same 19,837,935 zat payment. The user permits only Sapling inputs. The candidate cuts the fee from 20,000 to 10,000 zat by choosing Ironwood note 4. A test that checked only success and fees would miss this violation.

Reproduce [the ten-note case](cases/fuzz-42-55/report.json) by index, then check the [two-note input](cases/fuzz-42-55/small.json) with the setting restored. Expect exit codes `1` and `0` respectively.

```bash
build/zbench fuzz --seed 42 --start 55 --cases 1
build/zbench check cases/fuzz-42-55/small.json --candidate respect --out out/fixed-55.json
```

Run the same synthetic scenarios under both settings with the pinned SDK adapter.

```bash
build/zbench fuzz --cases 10000 --threads 8 --seed 42 --out out/dropped.json
build/zbench fuzz --cases 10000 --threads 8 --seed 42 --candidate respect --out out/restored.json
```

| Candidate | Scenarios | Forbidden sources | Incomplete | Exit |
| --- | ---: | ---: | ---: | ---: |
| `drop-setting` | 10,000 | 4,320 | 0 | 1 |
| `respect` | 10,000 | 0 | 0 | 0 |

These counts describe a deliberate caller error on targeted synthetic inputs. Open `out/dropped.json` and `out/restored.json` in the offline viewer to compare the runs. Each run writes a fresh directory under `out/fuzz/`. The summary's `artifacts` field points to the full issue log and individual examples. The first run reproduced 10 representative failures after reduction. Use [`--reduce-all`](docs/CONTRACT.md#fuzz) to repeat the process for every policy violation.

## 6. Testing

Run from the repository root. A full build registers `reducer`, `fuzz`, `core` and `sdk` in CTest. With Git 2.29+ the `history` suite tests the search against local fixture commits. The SDK suite requires the real executable. It checks specific verdicts, sides and note IDs, compares the ordered issue logs from one and four threads and regenerates the saved example.

```bash
adapter="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
ctest --test-dir build --output-on-failure
node --test tests/report/report.test.cjs tests/core/viewer.test.cjs
bash tests/sdk/demo.sh build/zbench "$adapter"
(cd adapters/zcash && cargo test --locked --release)
```

The first acceptance test is a 1 ZEC payment with only 0.90 ZEC in the permitted pool and another 0.20 ZEC elsewhere. A correct refusal passes. A successful plan using the excluded pool fails. A second positive control must succeed within the permitted pool. The [test matrix](docs/CONTRACT.md#tests) also covers allowed mixing, fees, incomplete evidence and deterministic replay.

## 7. Project Limitations

The 10,000-case experiment deliberately changes a caller setting in a test adapter. The SDK honored both settings in the recorded runs. The check concerns the wallet's promise to its user. It cannot certify anonymity, identify real users or establish that any deployed wallet is affected.

**Prior work and AI use.** Before Build Weekend, the team prepared the design with ChatGPT and built the initial viewer and [SDK experiment](evidence/c1/README.md). Codex reviewed both pull requests, fixed import and adapter errors, and generated the C++20 core, CLI, synthetic scenario generator, test cases and integration checks for Ravexi1. The recorded examples use the pinned Rust adapter. The commands above regenerate the reports. During Build Weekend, Codex assisted with the two-adapter runner, historical policy model, portable bilingual viewer, workflow template, fee tests, SDK replay, Git history search, composite action and documentation. [Dependency licenses, inspiration and reproducibility](evidence/weekend/) are documented separately. The team is responsible for review and the final submission.

## 8. Demo

Download the [offline viewer](report/ZBench.html), open the [before](evidence/zallet-755/reports/small-before.json) and [after](evidence/zallet-755/reports/small-after.json) reports and follow the [recording plan](docs/DEMO.md). The team will add the final video link after recording.
