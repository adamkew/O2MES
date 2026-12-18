#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
revision=b5cb90ca467a4be1832d7894728bea446608249c
dest=.runtime/goeteia
if [[ ! -d "$dest/.git" ]]; then
  git clone --no-hardlinks --no-checkout "${GOETEIA_SOURCE:-https://github.com/guenchi/Goeteia.git}" "$dest"
fi
if ! git -C "$dest" cat-file -e "$revision^{commit}" 2>/dev/null; then
  git -C "$dest" fetch --no-tags "${GOETEIA_SOURCE:-https://github.com/guenchi/Goeteia.git}" "$revision"
fi
if [[ "$(git -C "$dest" rev-parse HEAD)" != "$revision" || ! -f "$dest/rt/compile.mjs" ]]; then
  # Keep local changes safe. Never force checkout of a dirty tree.
  git -C "$dest" checkout --detach "$revision"
fi
npm ci --cache .runtime/npm-cache --no-audit --no-fund
