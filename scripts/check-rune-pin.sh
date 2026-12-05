#!/usr/bin/env bash
# Every Rune git dependency and [patch.crates-io] entry in Cargo.toml names one revision.
set -euo pipefail
cd "$(dirname "$0")/.."
revs=$(grep -o 'anomalyco/rune", rev = "[0-9a-f]*"' Cargo.toml | grep -o '[0-9a-f]\{40\}' | sort -u)
count=$(printf '%s\n' "$revs" | grep -c . || true)
if [[ $count -ne 1 ]]; then
  echo "Cargo.toml pins Rune at $count revisions; keep them at one:" >&2
  printf '  %s\n' $revs >&2
  exit 1
fi
echo "Rune pinned at $revs"
