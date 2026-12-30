#!/bin/sh
# Builds dist/engine.wasm, tests it and only then replaces the previous one.
# Usage: sh engine/build.sh
set -e
cd "$(dirname "$0")"
mkdir -p dist
# The two do not depend on each other, so they run at the same time.
sh ../scripts/blood.sh test &
tests=$!
built=0
sh ../scripts/blood.sh build . --target wasm32-unknown-unknown --emit cdylib -o dist/engine.new.wasm || built=1
wait $tests
[ $built = 0 ]
if node test/wasm.mjs dist/engine.new.wasm; then
    mv -f dist/engine.new.wasm dist/engine.wasm
    echo "dist/engine.wasm updated"
else
    echo "tests failed: dist/engine.wasm was not touched (failed build: dist/engine.new.wasm)" >&2
    exit 1
fi
