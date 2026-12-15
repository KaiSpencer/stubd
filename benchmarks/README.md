# Running benchmarks

Run `bun run bench` for smoke or `bun run bench --full` for the full suite.
Both print JSON to stdout.

## Reading benchmarks

Relevant PRs run `bun run bench` once on the checked-out code. See the
Benchmarks job log for the smoke results. Scheduled and manual runs compare
the selected commit with its first parent using the full suite. One runner
executes base then head with the head harness, the same Bun revision and
each tree's frozen dependencies. Download the artifact for both JSON files
and the Markdown summary. To regenerate the table, run
`bun /path/to/stubd/benchmarks/Metrics.ts` from the directory containing
`base.json` and `head.json`.

Cold and warm time fresh CLI processes registering against a new session
and its existing listener respectively. SDK and Effect import times include
Bun startup. Smoke samples each once, full reports the median of five.
Lifecycle RSS brackets repeated listener creation, first response and close.
RSS includes allocator and GC effects and cannot establish a leak.

Route tests hit the last registered literal at concurrency one. The one-route
case doubles as the serial baseline for concurrent requests. Full adds 10,000
routes and concurrency 50. Each workload excludes warmup and reports throughput
and nearest-rank p50/p95/p99 over 50 or 1,000 operations. History measures
local filtered reads over captured JSON. Treat deltas as leads for repeated
measurement given cache order, small samples and shared runner noise.

## Fixture workloads

Run `bun benchmarks/Fixtures.ts` to measure startup, unchanged reload, one
edit, export and 100 templated HTTP requests for 10, 100 and 1,000 routes.
This separate local harness requires the 0.2 fixture API. The comparison
workflow also runs against earlier versions that lack those methods.
