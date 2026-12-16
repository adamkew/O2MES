#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
revision=07db9a0f08b50aead343df0c6c1fda8b3b5a7022
dest=.runtime/goeteia
if [[ ! -d "$dest/.git" ]]; then
  git clone --no-hardlinks --no-checkout "${GOETEIA_SOURCE:-https://github.com/guenchi/Goeteia.git}" "$dest"
  git -C "$dest" checkout --detach "$revision"
fi
if [[ "$(git -C "$dest" rev-parse HEAD)" != "$revision" ]]; then
  echo "Expected Goeteia $revision at $dest" >&2
  exit 1
fi
npm ci --cache .runtime/npm-cache --no-audit --no-fund
