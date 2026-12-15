# ZBench

**Catch the Zcash payment that should have failed.**

A wallet user permits spending from Ironwood only. An update silently drops that preference. The payment succeeds, but it draws on a second shielded pool. ZBench will turn this difference into a small, repeatable test for the wallet team.

**Zcash Build Weekend Kazakhstan · VI — Developer Tools & Infrastructure · Prototype**

The [Rust adapter](adapters/zcash/) and the [offline report viewer](report/) run independently. In the [first SDK run](evidence/c1/README.md), the restricted profile refused the payment. Dropping the setting produced a plan using Sapling note 3. The C++20 runner, verdict engine and case reducer are still planned.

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

ZBench will give two wallet configurations the same synthetic balance and payment request, keep the user's intent separate, and inspect which inputs each configuration actually selected. A failing case will be reduced and exported for local replay and CI. A reviewer should be able to see which note broke the rule and why the original refusal was correct.

## 3. Zcash Integration

The planned C++20 runner will call a small separate adapter for [librustzcash](https://github.com/zcash/librustzcash). The first experiment uses `zcash_client_backend` 0.25.0, `FixedNotes`, `GreedyInputSelector` and two settings of `SpendPolicy`. The fee check uses a fixed historical [ZIP 317](https://zips.z.cash/zip-0317) profile.

Only synthetic notes are in scope. The adapter stops at a proposed payment. No signing, broadcast, personal addresses, account secrets or live balances are needed. Anyone given a report can read the synthetic values in it. A proposed transfer has no on-chain footprint. A mined transfer between shielded pools would reveal the net value moving between pools.

## 4. Installation

The viewer works in a modern browser with JavaScript and BigInt. Its tests use Node.js (tested with Node 24). For the adapter on Linux or WSL, install [rustup](https://rustup.rs) and the build tools for your distribution (`build-essential` on Ubuntu). Run Cargo inside `adapters/zcash` so rustup picks the pinned compiler. The first build downloads the toolchain and dependencies.

## 5. Running the Project

Open `report/index.html` from a local checkout. It starts with a labelled fixture. The file picker expects a single [report.json](docs/CONTRACT.md) with both profiles, findings and a verdict.

To reproduce the SDK responses from the repository root, run

```bash
cd adapters/zcash
cargo run --locked --quiet < ../../evidence/c1/requests.jsonl
```

Each output line is one adapter response. Generating a complete report from those lines is the planned C++ integration step.

## 6. Testing

Run both suites from the repository root. The adapter tests also replay the nine recorded requests and compare the responses byte for byte.

```bash
node --test tests/report/report.test.cjs
(cd adapters/zcash && cargo test --locked)
```

The first acceptance test is a 1 ZEC payment with only 0.90 ZEC in the permitted pool and another 0.20 ZEC elsewhere. A correct refusal passes. A successful plan using the excluded pool fails. A second positive control must succeed within the permitted pool. The [test matrix](docs/CONTRACT.md#tests) also covers allowed mixing, fees, incomplete evidence and deterministic replay.

## 7. Project Limitations

The experiment deliberately changes a caller setting in a test adapter. The SDK honored both settings in the recorded runs. The check concerns the wallet's promise to its user. It cannot certify anonymity, identify real users or establish that any deployed wallet is affected.

**Prior work and AI use.** Before Build Weekend, the team prepared the design with ChatGPT and built the initial viewer and [SDK experiment](evidence/c1/README.md). Codex reviewed both pull requests, fixed import and adapter errors, added regression tests and checked the recorded outputs. Each contributor will record further AI assistance, their own decisions and tests, and the licenses of reused components.

## 8. Demo

The [recording plan](docs/DEMO.md) covers a 2 min 40 s walkthrough. Video and tested release links will be added after implementation. The target is a local tool with an offline report.
