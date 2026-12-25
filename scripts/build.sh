#!/usr/bin/env bash
set -euo pipefail

# Builds Quake II (GMH-Code/Qwasm2, Yamagi Quake II on SDL2) to WebAssembly
#   -> dist/qwasm2/qwasm2.{js,wasm}   the engine
#      dist/qwasm2/ref_{gles3,soft}.wasm, game_baseq2.wasm   renderers and game, which it loads
#
# Everything is pinned: the upstream revision here, the toolchain in
# scripts/build-docker.sh. Runs inside emscripten/emsdk; `make build-wasm` does that
# through Docker.
#
# patches/  our changes to upstream's files, one per topic, applied in order. One that
#           does not apply stops the build.
# engine/   our own C files, compiled in.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="$ROOT_DIR/.tmp/qwasm2-build"
DIST_DIR="$ROOT_DIR/dist/qwasm2"

QWASM2_URL="https://github.com/GMH-Code/Qwasm2.git"
QWASM2_REV="${QWASM2_REV:-c9ab09343d587ee36392aaefe29755e9a149e3af}"   # 2026-04-18

echo "Fetching Qwasm2 @ ${QWASM2_REV}..."
rm -rf "$WORK_DIR"
mkdir -p "$WORK_DIR" "$DIST_DIR"
git init -q "$WORK_DIR"
git -C "$WORK_DIR" remote add origin "$QWASM2_URL"
git -C "$WORK_DIR" fetch -q --depth=1 origin "$QWASM2_REV"
git -C "$WORK_DIR" checkout -q FETCH_HEAD

echo "Patching..."
git -C "$WORK_DIR" apply --whitespace=nowarn "$ROOT_DIR"/patches/*.patch
cp "$ROOT_DIR"/engine/*.c "$WORK_DIR/src/backends/wasm/"

echo "Building..."
cd "$WORK_DIR"
export SOURCE_DATE_EPOCH=0   # upstream puts the build's date in the binary
emmake make -j"$(nproc)" config ref_soft ref_gles3 game
emmake make -j"$(nproc)" client   # links against the previous ones

cp release/qwasm2.js release/*.wasm "$DIST_DIR/"
ls -la "$DIST_DIR"/*.js "$DIST_DIR"/*.wasm
