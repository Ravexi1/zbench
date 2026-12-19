#!/usr/bin/env bash
# Builds the node and both complete Zallet wallets that run.sh compares.
# Usage: build.sh WORK_DIR [before|after|node]...
# Every component gets its own checkout and its own target directory, and uses
# the toolchain and the lockfile of its own revision. JOBS limits the compiler
# processes. Appends one line per binary to WORK_DIR/builds.tsv.
set -euo pipefail

zallet_url=https://github.com/zcash/zallet.git
zebra_url=https://github.com/ZcashFoundation/zebra.git
before=102151d7febb0354e0fbed4c85e66fb7cdccd4f0 # base of zallet#756
after=09ba1889368188bae553a306784dfe088ea53506  # merge of zallet#756
node=7121c82ba6795a151523d5b308a19743f4a1ade7   # zebra v6.2.3, the crates in Zallet's lockfile

checkout() { # DIR URL SHA
  [[ -d $1/.git ]] || git clone --quiet "$2" "$1"
  git -C "$1" checkout --quiet --detach "$3"
  [[ $(git -C "$1" rev-parse HEAD) == "$3" ]]
}

build() { # COMPONENT LOCKFILE BINARY CARGO_ARGS...
  local name=$1 lock=$2 binary=$3 start=$SECONDS status=ok sum=- changed
  shift 3
  changed=$(git status --porcelain | wc -l)
  if ((changed)); then
    echo "$name: expected a clean checkout in $PWD" >&2
    return 1
  fi
  echo "== $name: cargo $*" >&2
  CARGO_INCREMENTAL=0 cargo "$@" || status=failed
  [[ $status == ok ]] && sum=$(sha256sum "$binary" | cut -d' ' -f1)
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$name" "$(git rev-parse HEAD)" \
    "$changed" "$(rustc --version)" "$(sha256sum "$lock" | cut -d' ' -f1)" \
    "cargo $*" "$((SECONDS - start))" "$status" "$sum" >> "$out/builds.tsv"
  [[ $status == ok ]]
}

zallet() { # NAME SHA
  checkout "$out/zallet-$1" "$zallet_url" "$2"
  cd "$out/zallet-$1"
  # The two commands of the official Dockerfile. `zallet` only starts the backend.
  build "zallet-$1 launcher" Cargo.lock target/release/zallet \
    build --release --locked --jobs "$jobs" --bin zallet
  build "zallet-$1 wallet" backends/zebra/Cargo.lock backends/zebra/target/release/zallet-zebra \
    build --release --locked --jobs "$jobs" --manifest-path backends/zebra/Cargo.toml \
    --bin zallet-zebra --features rpc-cli,zcashd-import
  # The launcher looks for the backend next to itself.
  mkdir -p "$out/bin/$1"
  cp target/release/zallet backends/zebra/target/release/zallet-zebra "$out/bin/$1/"
}

zebra() {
  checkout "$out/zebra-node" "$zebra_url" "$node"
  cd "$out/zebra-node"
  # GCC 15 no longer includes <cstdint> by itself. Zallet's own config sets the same flag.
  CXXFLAGS="-include cstdint" build zebrad Cargo.lock target/release/zebrad \
    build --release --locked --jobs "$jobs" --bin zebrad --features indexer
  mkdir -p "$out/bin/node"
  cp target/release/zebrad "$out/bin/node/"
}

main() {
  out=$(realpath -m "${1:?usage: build.sh WORK_DIR [before|after|node]...}")
  shift
  jobs=${JOBS:-4}
  mkdir -p "$out"
  [[ -f $out/builds.tsv ]] || printf 'binary\tcommit\tchanged_files\tcompiler\tlockfile_sha256\tcommand\tseconds\tstatus\tbinary_sha256\n' > "$out/builds.tsv"
  # zebra-rpc clones and builds another Zallet when this variable is set.
  # Keep these builds in the checkout-specific target directories copied below.
  unset ZALLET CARGO_TARGET_DIR
  (($#)) || set -- before after node
  local part
  for part; do
    case $part in
      before) (zallet before "$before") ;;
      after) (zallet after "$after") ;;
      node) (zebra) ;;
      *) echo "unknown component: $part" >&2; exit 2 ;;
    esac
  done
}

main "$@"
