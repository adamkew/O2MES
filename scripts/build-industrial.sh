#!/usr/bin/env bash
# Optional native transports for the pinned industrial Swish. Modbus TCP is built in.
set -euo pipefail
cd "$(dirname "$0")/.."
src=.runtime/adamkew-swish
test -x "$src/build/release/bin/swish" || { echo "Run make bootstrap first" >&2; exit 1; }
if [[ -z "${INDUSTRIAL_PREFIX:-}" && -d .runtime/industrial-sdk ]]; then
  INDUSTRIAL_PREFIX=.runtime/industrial-sdk
fi
if [[ -n "${INDUSTRIAL_PREFIX:-}" ]]; then
  prefix=$(cd "$INDUSTRIAL_PREFIX" && pwd)
  export CMAKE_PREFIX_PATH="$prefix${CMAKE_PREFIX_PATH:+:$CMAKE_PREFIX_PATH}"
  export PKG_CONFIG_PATH="$prefix/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
fi
make -C "$src" mqtt
cmake -S "$src/adapters/opc-ua" -B "$src/build/opc-ua" -DBUILD_TESTING=ON
cmake --build "$src/build/opc-ua"
