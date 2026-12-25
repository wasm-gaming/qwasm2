#!/usr/bin/env bash
set -euo pipefail

# Downloads id Software's official demo of Quake II, the game data the tests run on
#   -> .tmp/quake2-demo/pak0.pak
# Its licence only allows passing on the whole archive: nothing of it is published, nor
# kept as a CI artifact.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT_DIR/.tmp/quake2-demo"
URL="https://deponie.yamagi.org/quake2/idstuff/q2-314-demo-x86.exe"
SHA256="7ace5a43983f10d6bdc9d9b6e17a1032ba6223118d389bd170df89b945a04a1e"

[ -f "$DEST/pak0.pak" ] && exit 0

mkdir -p "$DEST"
curl -fsSL --retry 3 "$URL" -o "$DEST/demo.exe"
echo "$SHA256  $DEST/demo.exe" | sha256sum -c --quiet -
unzip -qjo "$DEST/demo.exe" 'Install/Data/baseq2/pak0.pak' -d "$DEST"   # a self-extracting zip
rm "$DEST/demo.exe"
