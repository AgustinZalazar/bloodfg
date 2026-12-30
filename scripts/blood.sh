#!/bin/sh
# Runs blood with the isolated toolchain: sh scripts/blood.sh check
T="${BLOODFG_TOOLS:-$LOCALAPPDATA/bloodfg-tools}"
PATH="$T/blood/bin:$T/llvm/bin:$PATH"
export PATH
exec blood "$@"
