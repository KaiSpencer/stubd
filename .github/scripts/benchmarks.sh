#!/usr/bin/env bash
set -euo pipefail

# PR checkout is the synthetic merge. Its parents are the exact base and PR tip.
base=$(git rev-parse HEAD^1)
head=$(git rev-parse HEAD)
suite=--full
if [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  head=$(git rev-parse HEAD^2)
  suite=--smoke
fi

results="$RUNNER_TEMP/results"
mkdir -p "$results"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
measure() {
  local side=$1 sha=$2
  mkdir "$tmp/$side"
  git archive "$sha" -- . ':!repos' | tar -x -C "$tmp/$side"
  # Keep the workload identical even when the PR changes the harness.
  git archive "$head" benchmarks/Metrics.ts benchmarks/Smoke.ts | tar -x -C "$tmp/$side"
  (
    cd "$tmp/$side"
    bun install --frozen-lockfile
    BENCH_SHA="$sha" bun benchmarks/Smoke.ts "$suite" > "$results/$side.json"
  )
}
measure base "$base"
measure head "$head"
cd "$results"
bun "$tmp/head/benchmarks/Metrics.ts" | tee summary.md >> "$GITHUB_STEP_SUMMARY"
