# C3 · The fee, refusals and independence from a wallet

**Result.** The SDK fee matched ZIP 317 in every tested plan, to the last zatoshi. For each C1 request, Linux counted one read and one write matching the sizes of the request and the recorded answer.

Run on 16 December 2026 with `zcash_client_backend` 0.25.0 and Rust 1.100.1 on Ubuntu 26.04.1 under WSL 2. All notes are synthetic. Nothing was signed or broadcast.

## The fee

For height 3,500,000, [ZIP 317](https://zips.z.cash/zip-0317) asks for 5,000 zatoshi per logical action and at least two actions. Sapling counts the larger of its spends and outputs. Ironwood counts its actions. The lower fee in revision 2 starts at height 3,590,000 and does not apply here.

A plan does not list its action counts. [The test](../../tests/sdk/fees.rs) gets them from the functions the transaction builder uses to size each bundle, so dummy spends and outputs are included. The expected fee is worked out by hand.

| Plan | Sapling | Ironwood | Fee, zat |
| --- | ---: | ---: | ---: |
| `funded`, two Ironwood notes | 0 | 2 | 10,000 |
| Three Ironwood notes | 0 | 3 | 15,000 |
| `reserve`, one Sapling note | 2 | 2 | 20,000 |
| `pool-001` with the setting lost | 2 | 2 | 20,000 |
| Three Sapling notes | 3 | 2 | 25,000 |
| `noise-first`, all seven notes | 2 | 6 | 40,000 |

The same comparison holds for 18 mixtures of both pools, up to the 64 notes contract v1 allows.

This supports the formula in the [contract](../../docs/CONTRACT.md). For the tested plans with payment and change in Ironwood the fee is `5000 × (S + I)`, where `S` is 0 without Sapling notes and otherwise at least 2, and `I` is the number of Ironwood notes but at least 2.

## What a refusal means

`insufficient_funds` covers three different situations. `left` is what remains of the selected notes after the payment and the fee.

| Situation | SDK's answer |
| --- | --- |
| `left` is negative | Refused. The money does not cover the fee |
| `left` is 0, or at least 5,000 | Planned |
| `left` is 1 to 4,999 | Refused. The change would be too small to create |
| A dust note comes before a note that is enough by itself | Refused, although the payment is affordable. With the notes in the other order it is planned |

The last row uses `FixedNotes`, which hands out notes in list order. A database wallet withholds dust, so it may behave differently.

**For the core.** `available_zat` and `required_zat` alone do not show that a refusal was necessary. The core confirms a refusal only when exactly one note is permitted, and reports `AMBIGUOUS_REFUSAL` for several. To cover those without relying on the SDK's totals, it could try the largest permitted notes for every count of Sapling and Ironwood notes. If none leaves 5,000 zatoshi or more after the payment and the fee, the refusal is justified. The one exception is a selection that leaves exactly 0.

## Independence from a real wallet

[The test](../../tests/sdk/isolation.rs) starts the adapter with an empty environment in the root directory and replays the [C1 requests](../c1/requests.jsonl).

- The two nonempty C1 files must contain the same number of newline-terminated entries. The test compares every answer with its recorded line and checks the byte counts, read and write counts, and open file descriptors between requests. Each reply and shutdown have a five-second deadline.
- The test build has no dynamic imports of `socket`, `connect`, `getaddrinfo`, `sendto` or `recvfrom`.
- The test checks the lockfile against a short list of wallet, database and networking crates.

## T1 to T4

| Case | Core's verdict |
| --- | --- |
| T1, the setting is kept | Pass. Both sides refuse |
| T2, the setting is lost | Fail, `candidate/FORBIDDEN_SOURCE` |
| T3, enough permitted money | Pass. Both sides plan the payment |
| T4, both pools permitted | Pass. Mixing is allowed |

## How to reproduce

```bash
cd adapters/zcash
cargo test --locked --release
```

CI runs the same command on every pull request. T1 to T4 also run through the core in the `sdk` suite of CTest.

We also broke the adapter on purpose in 10 ways that change its behaviour, such as a fee one zatoshi too high, a different dust rule, a log file or a network connection. The new tests caught all 10.

## What this does not prove

- The action counts come from the builder's sizing functions. No transaction was built, so we did not count the actions of a real one.
- Read and write counters do not cover memory-mapped files. Imports and dependency lists alone cannot prove complete isolation. The test describes the measured requests and the named checks only.
- The results hold for the pinned versions only.

**AI use.** Claude Code helped Arman prepare the initial tests and report. The original run used Arman's computer. Following review, Codex helped Ravexi1 bound the response wait, check fixture lengths and clarify the limits of the measurements.
