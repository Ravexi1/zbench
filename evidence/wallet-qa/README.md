# C8 · The complete Zallet wallet before and after #756

**Result.** The running wallet has the bug from [Zallet #755](https://github.com/zcash/zallet/issues/755), and the [fix](https://github.com/zcash/zallet/pull/756) removes it. Before the fix, a payment from an Orchard-only address also spent a Sapling note. After it, the same payment is refused for insufficient funds, while an address with both receivers still pays.

Run on 19 December 2026 on a private regtest chain with worthless coins and keys made for each run. We built and ran everything twice and got the same results. The files here come from the second round, made from a clean clone with the commands below. Every row starts with 756.24505 in Sapling and 137.4988 in Ironwood. **Bold** marks money from a pool that the source address does not name.

| Source address and payment | [Before, 102151d](https://github.com/zcash/zallet/commit/102151d7febb0354e0fbed4c85e66fb7cdccd4f0) | [After, 09ba188](https://github.com/zcash/zallet/commit/09ba1889368188bae553a306784dfe088ea53506) |
| --- | --- | --- |
| Orchard only, pays 757.24505 | Sent: 137.4988 Ironwood + **756.24505 Sapling** | Refused: have 137.4988, need 757.24515 |
| Sapling only, pays 757.24505 | Sent: 756.24505 Sapling + **137.4988 Ironwood** | Refused: have 756.24505, need 757.24525 |
| Sapling only, pays 1 | Sent: **137.4988 Ironwood**, no Sapling | Sent: 756.24505 Sapling |
| Orchard only, pays 1 | Sent: 137.4988 Ironwood | Sent: 137.4988 Ironwood |
| Both receivers, pays 757.24505 | Sent: 137.4988 Ironwood + 756.24505 Sapling | Sent: 137.4988 Ironwood + 756.24505 Sapling |

An Orchard receiver names two pools, Orchard and Ironwood. Ironwood is active from block 1 here, so the Orchard address holds its money there. The third row shows that the old wallet crossed pools even when the permitted money was enough.

The spent notes are read from the wallet, not inferred from success. Each one is matched with the list of unspent notes taken before the payment. The node confirms the pools from the mined transaction: how many Sapling spends it has and how much value left each pool. After every refusal the same wallet paid the same amount from an address with both receivers, so the money was there and spendable. All amounts are in [results.jsonl](results.jsonl), two full RPC answers in [raw](raw/).

## The official test

[Zcash integration test #193](https://github.com/zcash/integration-tests/pull/193) changed `wallet_ironwood_crosspool.py` because of this fix. We ran both versions of the file unmodified, see [official.tsv](official.tsv).

| Version of the test | Wallet before | Wallet after |
| --- | --- | --- |
| Old: Orchard-only source, expects Sapling to be added | Passed | Failed: have 68.7491, need 832.2449 |
| New: source with both receivers | Passed | Passed |

The old test passed because it expected the behavior that #755 reports as a bug.

## Three different checks

| Check | What runs | Where |
| --- | --- | --- |
| One function | `spend_policy_for` from each revision inside a small program with the SDK | [PR #16](https://github.com/Ravexi1/zbench/pull/16) |
| Zallet's own tests | The same function inside Zallet's code, without a wallet, node or payment | [unit.txt](unit.txt) |
| The complete wallet | The built Zallet with its database, RPC server, note selection, proofs and a real node | This report |

Zallet's tests agree: 4 of 4 pass before the fix and 6 of 6 after it. The two tests added by #756 fail on the old code, which permits Sapling, Orchard and Ironwood for any shielded address.

## What was built and run

| Component | Version | Compiler |
| --- | --- | --- |
| Wallet before | `zallet` launcher and `zallet-zebra` 0.1.0-beta.2 at `102151d` | Rust 1.95.0 |
| Wallet after | The same two programs at `09ba188` | Rust 1.95.0 |
| Node | `zebrad` 6.2.3 at [`7121c82`](https://github.com/ZcashFoundation/zebra/commit/7121c82ba6795a151523d5b308a19743f4a1ade7) | Rust 1.91.0 |
| Test harness | `zcash/integration-tests` at [`799f127`](https://github.com/zcash/integration-tests/commit/799f127292919f0d7a7ff940a9cb5219d32b2809) | Python 3.14.4 |

All five programs built from clean checkouts with their own lockfiles and toolchains. Commands, full hashes, times and binary checksums are in [builds.tsv](builds.tsv). We chose Zebra 6.2.3 because it contains the same Zebra libraries that Zallet's lockfile pins. No separate indexer ran: `zallet-zebra` reads the node's state directly.

**Why the difference belongs to #756.** The second revision is the merge of one commit, [7a5defe](https://github.com/zcash/zallet/commit/7a5defe7210115e1ea1833189add725993a48e19), whose parent is the first revision. Only three files differ: the changelog, tests, and `payments.rs`, where the code of `spend_policy_for` changed. Lockfiles, build commands, node and harness are the same for both.

## How to reproduce

### Check the saved results offline

From the repository root, run `python3 tests/wallet-qa/test_evidence.py`. The same check runs in CTest as `wallet_evidence`. It verifies the ten cases, the two raw RPC recordings, the official test matrix and the unit test controls. This check reads committed files only. CI does not start a wallet or sign transactions.

### Repeat the full historical run

This separate experiment signs transactions with throwaway keys inside a private regtest network. It needs x86-64 Linux or WSL with unprivileged user and network namespaces, [rustup](https://rustup.rs), about 15 GB of disk and an hour and a half. On Ubuntu 26.04, install the prerequisites with

```bash
sudo apt-get install -y --no-install-recommends build-essential git clang llvm-dev libclang-dev protobuf-compiler pkg-config python3-toml iproute2 util-linux diffutils
```

Run these commands from the repository root with an empty work directory.

```bash
work=~/zbench-wallet-qa
bash tests/wallet-qa/build.sh "$work" &&
bash tests/wallet-qa/unit.sh "$work" out/wallet-qa &&
bash tests/wallet-qa/run.sh "$work" out/wallet-qa
```

Setup needs internet access to fetch dependencies and repositories. On its first invocation, `run.sh` fetches the integration test harness. Every payment runs in a network namespace with only the loopback interface. Keys, addresses and transaction IDs are new each time, so `results.jsonl` leaves them out.

The scripts compare `unit.txt`, `official.tsv` and `results.jsonl` with the recorded files here. They exit with an error on differences, including a missing case or a different reason for a refusal. Two new unit tests must fail on the old code. Only the old official integration test must fail on the fixed wallet, as shown above. See `out/wallet-qa/log/` for details.

## What this does not prove

- **Not a real network.** One node, one account, one note per pool and all upgrades active from block 1. No note was in the older Orchard pool.
- **One way to pay.** Only `z_sendmany` was run. `pczt_create` uses the same function but was not tested. The wallet's other backend, Zaino, was not built.
- **Two historical beta revisions.** This says nothing about current Zallet releases, and it does not show that any user was affected.
- **Regtest signing.** A complete wallet cannot pay without signing. The harness created throwaway keys and the wallet signed regtest transactions with them. No real wallet, key, coin or public network was used.
- **Not ZBench itself.** This confirms the real case behind the demo. It does not test the ZBench checker.

## One sentence for the README and the video

> We built the complete Zallet wallet before and after its fix for issue #755 and ran both on a private test chain: asked for more than its Orchard-only address could cover, the old wallet also spent a Sapling note, and the fixed wallet refused.

**AI use.** Claude Code prepared the original scripts and report and ran the full experiment on Arman's computer. OpenAI Codex added the offline checks and tightened error handling during [review of PR #21](https://github.com/Ravexi1/zbench/pull/21).
