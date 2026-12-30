#!/bin/sh
# Builds dist/engine.wasm, tests it and only then replaces the previous one.
# Usage: sh engine/build.sh
set -e
cd "$(dirname "$0")"
mkdir -p dist

# The random sequences are slow and independent: each runs in its own process, after the timed test.
check() {
    node test/wasm.mjs dist/engine.new.wasm '^(?!random)' || return 1
    pids=
    for seed in 1 2 3 4; do
        node test/wasm.mjs dist/engine.new.wasm "^random sequence, seed $seed\$" &
        pids="$pids $!"
    done
    failed=0
    for pid in $pids; do wait "$pid" || failed=1; done
    return $failed
}

sh ../scripts/blood.sh test
sh ../scripts/blood.sh build . --target wasm32-unknown-unknown --emit cdylib -o dist/engine.new.wasm
if check; then
    mv -f dist/engine.new.wasm dist/engine.wasm
    echo "dist/engine.wasm updated"
else
    echo "tests failed: dist/engine.wasm was not touched (failed build: dist/engine.new.wasm)" >&2
    exit 1
fi
