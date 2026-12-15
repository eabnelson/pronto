#!/usr/bin/env bash
# Keep the linked Vercel project root stable while building from the monorepo.
set -euo pipefail
cd "$(dirname "$0")/.."
for asset in app.js app_bg.wasm index.html; do
  if [[ ! -s "adapter/web/public/app/$asset" ]]; then
    echo "Missing browser asset $asset. Run scripts/build-canvas.sh before uploading." >&2
    exit 1
  fi
done
bun run build
test -s apps/web/api/index.mjs
# Personal canvases intentionally omit the Pronto tour. A stale production
# canvas would still show a feed but silently disable the guided activities.
if ! grep -q '[^[:space:]]' adapter/web/public/app/client-name.txt 2>/dev/null; then
  if ! grep -qF 'sample-ready' adapter/web/public/app/index.html ||
     ! LC_ALL=C grep -aqF '__sampleAction' adapter/web/public/app/app_bg.wasm; then
    echo "The Pronto demo is missing from the browser build. Run scripts/build-canvas.sh before uploading." >&2
    exit 1
  fi
fi
mkdir -p apps/web/public
cp -R adapter/web/public/. apps/web/public/
# An older build copied this file as a static asset, which bypasses documentation updates.
rm -f apps/web/public/agent-setup.md
