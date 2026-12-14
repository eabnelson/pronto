#!/usr/bin/env bash
# Exercise the workspace contract, the installed Function and its callers offline.
set -euo pipefail
cd "$(dirname "$0")/.."

bun run generate:contract --check
bun run zo:check --offline
bun run typecheck
bun run --cwd packages/contracts typecheck
for package in apps/server packages/channels packages/local-agent; do
  bun run --cwd "$package" typecheck
done
for package in apps/web apps/server packages/channels packages/local-agent; do
  bun test --cwd "$package"
done
bun run build
