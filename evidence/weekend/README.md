# Build Weekend evidence

## Reproduce the measurements

Run on Linux x86-64, from the repository root after the [build](../../README.md#4-installation). The following commands require no keys, accounts, payment network or wallet history. The two 10,000-case runs take longer than the normal test suite and are deliberately kept out of the PR workflow.

```bash
adapter="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
"$adapter" < evidence/c1/requests.jsonl | cmp - evidence/c1/responses.jsonl
bash tests/sdk/demo.sh build/zbench "$adapter"
(cd adapters/zcash && cargo test --release --locked zip317_checked_against_padded_proposals)
python3 tools/licenses.py | cmp - evidence/weekend/crates.tsv
python3 tools/verify_batch.py build/zbench "$adapter"
```

The first comparison covers all nine [C1 requests](../c1/requests.jsonl) byte for byte. The demo checks reduction, replay, a restored restriction, a permitted payment and a missing executable. It then regenerates the single-file viewer in memory from SDK responses and compares the bytes. The batch check compares all counters, families and examples, dropping only the random run directory.

| Seed 42, indices 0–9999 | Passed | Forbidden inputs in a scenario | Incomplete | Representative replays |
| --- | ---: | ---: | ---: | ---: |
| [Candidate drops the setting](drop-setting.json) | 5,680 | 4,320 | 0 | 10 |
| [Candidate keeps the setting](respect.json) | 10,000 | 0 | 0 | 0 |

Each run uses two copies of the same locked Rust build with eight workers. Changing the candidate profile deliberately isolates a caller error. The 4,320 failures describe these synthetic cases only. The portable case viewer instead compares two distinct callers with identical profiles, one of which explicitly models the error. See the [Zallet scenario](../../cases/zallet-755/) for that boundary.

## ZIP 317 at the SDK boundary

The [Rust test](../../adapters/zcash/src/plan.rs) reads the original `zcash_client_backend` 0.25.0 proposal *before* serialization. It checks that there are no transparent, legacy Orchard or prior-step inputs. It takes the larger of Sapling inputs and padded outputs, including change and `balance().dummy_outputs()`. For Ironwood it asks `ironwood_action_count` for the count with the step's own padding and Ironwood v3. For this narrow profile the [ZIP 317](https://zips.z.cash/zip-0317) fee in zat is `5,000 × max(2, Sapling actions + Ironwood actions)`. The test compares that number to the adapter's reported fee without using the SDK fee calculator to obtain the expected number.

| Successful proposal | Sapling | Ironwood | Calculated and reported |
| --- | ---: | ---: | ---: |
| [Case 55](../../cases/fuzz-42-55/small.json), Sapling only | 2 | 2 | 20,000 zat |
| Case 55, default policy | 0 | 2 | 10,000 zat |
| [Funded](../../cases/funded.json), Ironwood only | 0 | 2 | 10,000 zat |

The test checks the fee arithmetic on these SDK proposals. It trusts the SDK's bundle counts. The v1 JSON format omits padding, so a standalone C++ comparison cannot make that claim and keeps `fee_check: unverified`. For a refusal with a single eligible input, [the core](../../docs/CONTRACT.md#3-решение-c) separately checks the pinned SDK's available and required amounts against the fee or minimum-change threshold. Ambiguous refusals remain incomplete.

## Dependencies and attribution

- The release build uses [nlohmann/json 3.12.0](https://github.com/nlohmann/json/blob/v3.12.0/LICENSE.MIT) under MIT when CMake downloads the dependency. A compatible local installation takes precedence.
- [228 external Rust packages](crates.tsv) are listed by crate, version, declared license and source for the locked Linux dependency graph, including build and test dependencies. [Cargo.lock](../../adapters/zcash/Cargo.lock) records exact package checksums. Regenerate with [tools/licenses.py](../../tools/licenses.py) after Cargo has fetched dependencies. This inventory records metadata, not a legal clearance or license grant.
- The offline HTML bundles the team's JavaScript and CSS with synthetic SDK data. It uses system fonts. Python and Node tests need only their standard libraries. CI uses [actions/checkout](https://github.com/actions/checkout/blob/main/LICENSE) and [actions/cache](https://github.com/actions/cache/blob/main/LICENSE).
- [Xiphos](https://github.com/beriktassuly/xiphos-zcash-prototype) inspired the link to a concrete upstream case. [ZecGuard](https://github.com/Cry216/For-tournament-Zcash) inspired a portable demo. The ZBench implementation and recordings were made independently. No competitor code, data or artwork was included.
