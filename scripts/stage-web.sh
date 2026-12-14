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
mkdir -p apps/web/public
cp -R adapter/web/public/. apps/web/public/
# An older build copied this file as a static asset, which bypasses documentation updates.
rm -f apps/web/public/agent-setup.md
