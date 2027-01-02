#!/usr/bin/env bash
# Builds the Rune web client into the web app, which serves it at /app.
#   scripts/build-canvas.sh          # size-optimized release (fat LTO, opt-level=z, panic=abort, wasm-opt -Oz)
#   scripts/build-canvas.sh --dev    # quicker, larger
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_PROFILE_RELEASE_LTO="${CARGO_PROFILE_RELEASE_LTO:-fat}"
export CARGO_PROFILE_RELEASE_OPT_LEVEL="${CARGO_PROFILE_RELEASE_OPT_LEVEL:-z}"
export CARGO_PROFILE_RELEASE_PANIC="${CARGO_PROFILE_RELEASE_PANIC:-abort}"
EXTRA_ARGS=()
IS_DEV=0
HAS_OPT=0
for arg in "$@"; do
  [ "$arg" = "--dev" ] && IS_DEV=1
  [ "$arg" = "--opt" ] && HAS_OPT=1
done
if [ "$IS_DEV" -eq 0 ] && [ "$HAS_OPT" -eq 0 ] && command -v wasm-opt >/dev/null 2>&1; then
  EXTRA_ARGS+=(--opt)
fi
scripts/web-build.sh zo-feed-canvas --out adapter/web/public/app ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"} "$@"
