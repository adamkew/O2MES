#!/usr/bin/env bash
# Build the non-threaded Chez runtime's Swish dependencies inside this checkout.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .runtime
src=.runtime/adamkew-swish
revision=36ff655cd3e38d9f984b500ce1b81bd668ee2e5a
if [[ ! -d "$src/.git" ]]; then
  git clone --no-hardlinks --no-checkout \
    "${SWISH_SOURCE:-https://github.com/adamkew/swish.git}" "$src"
  git -C "$src" checkout --detach "$revision"
fi
cd "$src"
if [[ "$(git rev-parse HEAD)" != "$revision" ]]; then
  echo "Expected adamkew/swish ($revision) under .runtime/adamkew-swish" >&2
  exit 1
fi
if [[ -n "${LIBUV_SOURCE:-}" && ! -e libuv/.git ]]; then
  git clone --no-hardlinks "$LIBUV_SOURCE" libuv
fi
git submodule update --init libuv
./configure --scheme="$(command -v "${SCHEME_BIN:-scheme}")"
make -j2
