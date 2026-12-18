#!/usr/bin/env bash
# Keep third-party code, benchmark inputs and captured logs outside git and image layers.
set -euo pipefail
cd "$(dirname "$0")/../.."
base=.runtime/shadow-sources
mkdir -p "$base"
checkout() {
  local name=$1 repo=$2 rev=$3
  shift 3
  local dest="$base/$name"
  if [[ ! -d "$dest/.git" ]]; then
    [[ ! -e "$dest" ]] || { echo "Refusing to replace $dest" >&2; exit 1; }
    local stage
    stage=$(mktemp -d "$base/fetch-$name.XXXXXXXX")
    git init -q "$stage"
    git -C "$stage" remote add origin "https://github.com/$repo.git"
    git -C "$stage" config remote.origin.promisor true
    git -C "$stage" config remote.origin.partialclonefilter blob:none
    git -C "$stage" fetch --depth 1 --filter=blob:none origin "$rev"
    if [[ "$1" != --no-cone ]]; then git -C "$stage" sparse-checkout init --cone; fi
    git -C "$stage" sparse-checkout set "$@"
    git -C "$stage" checkout -q --detach "$rev"
    mv "$stage" "$dest"
  fi
  [[ "$(git -C "$dest" rev-parse HEAD)" == "$rev" ]] || { echo "Verify $dest at $rev" >&2; exit 1; }
}
fetch() {
  case "$1" in
    synthetic) checkout synthetic aletheia-ops/synthetic-fab-simulator 63c3d3b27c2816ebe4bc9168c92d699db15fa93b src layout examples ;;
    pyscfab) checkout pyscfab prosysscience/PySCFabSim-release 0dbff6a55c30978aa7d61d4cbd42cbf550c48e9a simulation datasets ;;
    machining) checkout machining HoneyMeta/SimFactory 8c93958251ee5e563a5163359ee5c22b892e8bc3 vfactory plants ;;
    fastory)
      checkout fastory-repo waeltut/DigitalTwin 88c7f896d106311e9e8fe4f1ac9a140752799ce9 --no-cone /fastory-simulator/public/Simulator.js
      ;;
    all) for name in synthetic pyscfab machining fastory; do fetch "$name"; done ;;
    *) echo "Unknown virtual plant" >&2; exit 2 ;;
  esac
}
fetch "$1"
