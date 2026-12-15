# C1 · First run of the real SDK

**Result.** The lost setting is reproducible. On `pool-001` the `respect` profile was refused, while `drop-setting` got a plan that spends the forbidden Sapling note 3. The deliberate mistake is in our adapter: in both cases the SDK obeyed the policy it was given.

Run on 15 December 2026. All notes are synthetic. Planning only: nothing was signed or broadcast.

| Case | `respect` | `drop-setting` |
| --- | --- | --- |
| `pool-001` | Refused. 0.90 available, 1.0001 ZEC required | Planned: notes 3, 1, 2. Change 0.0998, fee 0.0002 |
| `noise-last`, noise at the end of the list | Refused. 0.94 available, 1.0003 required | Planned: notes 3, 1, 2. **The noise is not used** |
| `noise-first`, noise at the start of the list | Refused. 0.94 available, 1.0003 required | Planned: all seven notes. Change 0.1396, fee 0.0004 |
| `reserve`, a single 1.20 note in Sapling | Refused. 0 available | Planned: note 1. Change 0.1998, fee 0.0002 |
| `funded`, 1.10 in Ironwood | Planned: notes 1, 2. Change 0.0999, fee 0.0001 | Not run |

In every plan the payment and the change go to Ironwood, and the inputs equal the payment plus change plus fee. Exact amounts are in [responses.jsonl](responses.jsonl), the inputs in [requests.jsonl](requests.jsonl).

## What is fixed

| Parameter | Value |
| --- | --- |
| SDK | `zcash_client_backend` 0.25.0, default features plus `test-dependencies`. Other versions are in [Cargo.lock](../../adapters/zcash/Cargo.lock) |
| Compiler and system | Rust 1.100.1, Ubuntu 26.04.1 on WSL 2 |
| Network | Mainnet parameters, target height 3,500,000, anchor 3,499,999 |
| Selection and change | `GreedyInputSelector`, `SingleOutputChangeStrategy`, standard ZIP 317 fee, Ironwood as the fallback change pool |
| Confirmations | `ConfirmationsPolicy::default()`. `FixedNotes` ignores it |
| Recipient | One Orchard address from the all-zero seed, as in the SDK's own tests. Its key is public, so never send real funds to it |

## How to reproduce

You need Linux or WSL, the `build-essential` package and [rustup](https://rustup.rs). Rustup installs the right Rust version by itself.

```bash
cd adapters/zcash
cargo test --locked
cargo run --locked --quiet < ../../evidence/c1/requests.jsonl | cmp - ../../evidence/c1/responses.jsonl && echo same
```

To check that no network is needed after the build:

```bash
unshare -rn "${CARGO_TARGET_DIR:-target}/debug/zbench-zcash-adapter" < ../../evidence/c1/requests.jsonl
```

## To agree with the team

1. **Noise in the reduction example.** `FixedNotes` takes notes in order and stops once they cover the amount. With notes 4–7 at the end, reduction removes notes the violating plan never used. Suggestion: put them first.
2. **Order of `selected_ids`.** The SDK returned `[3, 1, 2]`, the hand-written fixture has `[1, 2, 3]`. Compare them as a set. The adapter keeps the SDK's order.
3. **Refusal fields.** The SDK returns both amounts. The adapter reports them as `available_zat` and `required_zat`, which the contract does not name yet.
4. **`source: null`.** The adapter answers this when it rejects a request before calling the SDK. The contract only describes `sdk` and `fixture`.
5. **The Orchard pool.** The SDK's default policy permits it too. It is left out of `effective_allowed` because contract v1 has no such pool.

## What this run does not prove

- The fees match a manual calculation with the contract's formula. We have not read the action counts from the SDK; that is task C3.
- No released wallet was tested. Near the fee threshold `FixedNotes` behaves differently from SQLite.

**AI use.** Claude Code wrote the adapter, the tests and this report. The run was made on Arman's computer. No human review yet.
