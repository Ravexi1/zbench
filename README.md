# ZBench

**Catch the Zcash payment that should have failed.**

A wallet user permits spending from Ironwood only. An update silently drops that preference. The planner now includes a second shielded pool. ZBench turns that change into a small, repeatable test for the wallet team.

**Zcash Build Weekend Kazakhstan · VI — Developer Tools & Infrastructure · Prototype**

The [C++20 core](core/) compares two profiles through the [Rust adapter](adapters/zcash/). In the [recorded example](cases/recorded/report.json), only 0.90 ZEC is permitted for a 1 ZEC payment. The restricted profile refuses it. The other profile uses 0.20 ZEC from Sapling note 3, triggering `FORBIDDEN_SOURCE`.

**Try the report without building.** From a local checkout open `report/index.html`, then load `cases/recorded/report.json`. The initial screen is labelled FIXTURE. The saved SDK run is labelled RECORDED.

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

The runner calls a separate adapter for [librustzcash](https://github.com/zcash/librustzcash). The [pinned experiment](evidence/c1/README.md) uses `zcash_client_backend` 0.25.0, `FixedNotes`, `GreedyInputSelector` and two settings of `SpendPolicy`. C++ verifies conservation of value using the SDK fee. The independent [ZIP 317](https://zips.z.cash/zip-0317) check remains `unverified` because v1 lacks padded action counts.

Only synthetic notes are in scope. The adapter stops at a proposed payment. No signing, broadcast, personal addresses, account secrets or live balances are needed. Anyone given a report can read the synthetic values in it. A proposed transfer has no on-chain footprint. A mined transfer between shielded pools would reveal the net value moving between pools.

## 4. Installation

Use Linux or WSL, a C++20 compiler, CMake 3.20+, Python 3.9+ for tests and [rustup](https://rustup.rs) for live comparisons. Tested on Debian 13 with GCC 14, CMake 3.31, Python 3.12, Rust 1.100.1 and Node 24. On Ubuntu the build packages are `build-essential cmake python3`. CMake uses an installed [nlohmann/json](https://github.com/nlohmann/json/tree/v3.12.0) 3.11+ (MIT) or downloads 3.12.0 with a pinned SHA-256. Cargo uses the checked-in lockfile. After setup, checks and the viewer work offline.

From the repository root in Bash, build both modules and register the live tests.

```bash
(cd adapters/zcash && cargo build --locked --release)
adapter="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DZBENCH_TEST_ADAPTER="$adapter"
cmake --build build --parallel 3
```

For a C++-only build, skip Cargo and omit `-DZBENCH_TEST_ADAPTER` in a fresh build directory. The recorded comparison and the core tests still work. Use `--adapter PATH` for a custom executable location. Use an absolute path for a custom `CARGO_TARGET_DIR`.

## 5. Running the Project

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

Run from the repository root. A full build registers `reducer`, `fuzz`, `core` and `sdk` in CTest. The SDK suite requires the real executable. It checks specific verdicts, sides and note IDs, compares the ordered issue logs from one and four threads and regenerates the saved example.

```bash
ctest --test-dir build --output-on-failure
node --test tests/report/report.test.cjs tests/core/viewer.test.cjs
(cd adapters/zcash && cargo test --locked --release)
```

The first acceptance test is a 1 ZEC payment with only 0.90 ZEC in the permitted pool and another 0.20 ZEC elsewhere. A correct refusal passes. A successful plan using the excluded pool fails. A second positive control must succeed within the permitted pool. The [test matrix](docs/CONTRACT.md#tests) also covers allowed mixing, fees, incomplete evidence and deterministic replay.

## 7. Project Limitations

The experiment deliberately changes a caller setting in a test adapter. The SDK honored both settings in the recorded runs. The check concerns the wallet's promise to its user. It cannot certify anonymity, identify real users or establish that any deployed wallet is affected.

**Prior work and AI use.** Before Build Weekend, the team prepared the design with ChatGPT and built the initial viewer and [SDK experiment](evidence/c1/README.md). Codex reviewed both pull requests, fixed import and adapter errors, and generated the C++20 core, CLI, synthetic scenario generator, test cases and integration checks for Ravexi1. The recorded examples use the pinned Rust adapter. The commands above regenerate the reports. Human review and a complete third-party license inventory remain part of the release checklist.

## 8. Demo

The [recording plan](docs/DEMO.md) covers a 2 min 40 s walkthrough. Video and tested release links will be added after implementation. The target is a local tool with an offline report.
