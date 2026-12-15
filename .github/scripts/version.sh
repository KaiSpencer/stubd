#!/usr/bin/env bash
set -euo pipefail

# Rehearse a manifest-only release without touching the checkout or its artifacts.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/workspace" "$tmp/consumer"
git archive HEAD -- apps/cli apps/docs/package.json packages scripts tests \
  package.json bun.lock bunfig.toml tsconfig.json tsconfig.base.json README.md LICENSE |
  tar -x -C "$tmp/workspace"
cd "$tmp/workspace"
bun install --frozen-lockfile --ignore-scripts
manifest=packages/stubd/package.json
jq '.version = "99.0.0-rehearsal.1"' "$manifest" > bumped.json
mv bumped.json "$manifest"
bun run build:local

# Exercise the actual packed executable outside the build tree.
tar -xzf dist/stubd.tgz -C ../consumer
for bin in dist/stubd ../consumer/package/cli.js; do
  STUBD_BIN="$bin" STUBD_TARBALL=dist/stubd.tgz \
    bun test ./tests/journeys/version.test.ts
done
