#!/usr/bin/env bash
# Example hook for a repository with the same Rust adapter layout as ZBench.
# Run from the root of one checkout. Argument 1 is the desired absolute path.
set -euo pipefail
cd adapters/zcash
cargo build --locked --release --bin zbench-zcash-adapter
install -m 755 "${CARGO_TARGET_DIR:-target}/release/zbench-zcash-adapter" "$1"
