#!/bin/sh
# Builds dist/engine.wasm, tests it and only then replaces the previous one.
# Usage: sh engine/build.sh
set -e
cd "$(dirname "$0")"
mkdir -p dist
sh ../scripts/blood.sh test
sh ../scripts/blood.sh build . --target wasm32-unknown-unknown --emit cdylib -o dist/engine.new.wasm
if node test/wasm.mjs dist/engine.new.wasm; then
    mv -f dist/engine.new.wasm dist/engine.wasm
    echo "dist/engine.wasm updated"
else
    echo "tests failed: dist/engine.wasm was not touched (failed build: dist/engine.new.wasm)" >&2
    exit 1
fi
