#!/usr/bin/env bash
set -euo pipefail

results="$RUNNER_TEMP/results"
mkdir -p "$results"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
measure() {
  local side=$1 sha=$2
  mkdir "$tmp/$side"
  git archive "$sha" -- . ':!repos' | tar -x -C "$tmp/$side"
  # Keep the workload identical even when the PR changes the harness.
  git archive HEAD benchmarks/Metrics.ts benchmarks/Smoke.ts | tar -x -C "$tmp/$side"
  (
    cd "$tmp/$side"
    bun install --frozen-lockfile
    BENCH_SHA="$sha" bun benchmarks/Smoke.ts --full > "$results/$side.json"
  )
}
measure base "$(git rev-parse HEAD^1)"
measure head "$(git rev-parse HEAD)"
cd "$results"
bun "$tmp/head/benchmarks/Metrics.ts" | tee summary.md >> "$GITHUB_STEP_SUMMARY"
