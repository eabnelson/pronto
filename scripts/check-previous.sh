#!/usr/bin/env bash
# Exercise today's Rust client against the last pre-negotiation host and Function.
set -euo pipefail
cd "$(dirname "$0")/.."
previous=3e8cd58cec086093776846cf341e85395c3f5910
if ! git cat-file -e "$previous^{commit}" 2>/dev/null; then
  echo "Missing the reviewed adapter commit. Fetch repository history to run this check." >&2
  exit 1
fi
# This fixture predates the adapter/ and contracts/ directories. All paths
# below refer to the archived tree, including the working directory for Bun.
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
git archive "$previous" package.json bun.lock packages apps/server apps/web/package.json apps/web/scripts apps/web/src apps/web/content | tar -x -C "$work"
(
  cd "$work"
  bun install --frozen-lockfile --ignore-scripts
  bun run --cwd apps/web prepare:gen
)
ZO_FEED_PREVIOUS_HOST="$work/apps/web" cargo test -p feed-core --locked --test local -- --ignored
