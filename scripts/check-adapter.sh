#!/usr/bin/env bash
# Exercise the workspace contract, the installed Function and its callers offline.
set -euo pipefail
cd "$(dirname "$0")/.."

bun run generate:contract --check
bun run zo:check --offline
bun run typecheck
for package in contracts/api contracts/coordination contracts/live adapter/server adapter/channels adapter/local-agent adapter/media-metadata; do
  bun run --cwd "$package" typecheck
done
for package in adapter/web adapter/server adapter/channels adapter/local-agent; do
  bun test --cwd "$package"
done
bun run build
