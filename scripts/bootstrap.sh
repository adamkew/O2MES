#!/usr/bin/env bash
# Build the non-threaded Chez runtime's Swish dependencies inside this checkout.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .runtime
src=.runtime/swish
revision=a05e807530394fd5950d9b84bc38281cb605f8ea
if [[ ! -d "$src/.git" ]]; then
  git clone --no-hardlinks --branch v3.0.0 --depth 1 \
    "${SWISH_SOURCE:-https://github.com/becls/swish.git}" "$src"
fi
cd "$src"
if [[ "$(git rev-parse HEAD)" != "$revision" ]]; then
  echo "Expected Swish v3.0.0 ($revision) under .runtime/swish" >&2
  exit 1
fi
if [[ -n "${LIBUV_SOURCE:-}" && ! -e libuv/.git ]]; then
  git clone --no-hardlinks "$LIBUV_SOURCE" libuv
fi
git submodule update --init libuv
./configure --scheme="$(command -v "${SCHEME_BIN:-scheme}")"
make -j2
