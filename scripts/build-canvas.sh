#!/usr/bin/env bash
# Builds the Rune web client into the web app, which serves it at /app.
#   scripts/build-canvas.sh          # size-optimized release (fat LTO, opt-level=z, panic=abort)
#   scripts/build-canvas.sh --dev    # quicker, larger
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_PROFILE_RELEASE_LTO="${CARGO_PROFILE_RELEASE_LTO:-fat}"
export CARGO_PROFILE_RELEASE_OPT_LEVEL="${CARGO_PROFILE_RELEASE_OPT_LEVEL:-z}"
export CARGO_PROFILE_RELEASE_PANIC="${CARGO_PROFILE_RELEASE_PANIC:-abort}"
scripts/web-build.sh zo-feed-canvas --out adapter/web/public/app "$@"
