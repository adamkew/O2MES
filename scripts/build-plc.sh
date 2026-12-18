#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v docker >/dev/null && [[ -x /Applications/Docker.app/Contents/Resources/bin/docker ]]; then
  export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
fi
data=.runtime/awlsim-build
mkdir -p "$data"
archive="$data/awlsim.tar.gz"
if [[ ! -f "$archive" ]]; then
  curl -fsSL --max-time 120 https://files.pythonhosted.org/packages/9a/06/7523925685a87ade230fe8ca53a0b757bfa423330cbe1214b1a8764e2a5c/awlsim-0.78.0.tar.gz -o "$archive.part"
  mv "$archive.part" "$archive"
fi
echo "1b95b8dcd8b03792cf036b8cf49918ab521efc20acd5da0f595c2dc4689ca587  $archive" | shasum -a 256 -c -
docker build --network none --pull=false -f scripts/industrial/PLC.Dockerfile -t o2mes/awlsim:0.78.0 "$data"
