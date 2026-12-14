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
mkdir -p apps/web/api apps/web/public
cp adapter/web/api/index.mjs apps/web/api/
cp -R adapter/web/public/. apps/web/public/
