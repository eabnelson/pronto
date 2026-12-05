#!/usr/bin/env bash
# Builds the Rune web client into the web app, which serves it at /app beside the legacy UI.
#   scripts/build-canvas.sh          # optimized
#   scripts/build-canvas.sh --dev    # quicker, larger
set -euo pipefail
cd "$(dirname "$0")/.."
scripts/web-build.sh zo-feed-canvas --out apps/web/public/app "$@"
sed -i.bak 's|<title>Rune</title>|<title>Zo Feed</title>|' apps/web/public/app/index.html && rm apps/web/public/app/index.html.bak
