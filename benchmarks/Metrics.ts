import assert from "node:assert/strict";
import { Schema } from "effect";

export const workload = (full: boolean) => ({
  suite: full ? "full" : "smoke",
  routes: full ? [1, 100, 10000] : [1, 100],
  concurrency: full ? [1, 10, 50] : [1, 10],
  requests: full ? 1000 : 50,
  warmup: full ? 20 : 3,
  processes: full ? 5 : 1,
  cycles: full ? 100 : 3,
  history: full ? 100 : 20,
});

export function percentiles(samples: number[]) {
  assert(samples.length);
  const sorted = samples.toSorted((a, b) => a - b);
  const rank = (p: number) => sorted[Math.ceil(p * sorted.length) - 1] ?? 0;
  return { p50Ms: rank(0.5), p95Ms: rank(0.95), p99Ms: rank(0.99) };
}

export const Result = Schema.Struct({
  sha: Schema.String,
  environment: Schema.Record(Schema.String, Schema.String),
  workload: Schema.Struct({
    suite: Schema.String,
    routes: Schema.Array(Schema.Int),
    concurrency: Schema.Array(Schema.Int),
    requests: Schema.Int,
    warmup: Schema.Int,
    processes: Schema.Int,
    cycles: Schema.Int,
    history: Schema.Int,
  }),
  metrics: Schema.Record(Schema.String, Schema.Finite),
});

export function compare(base: typeof Result.Type, head: typeof Result.Type) {
  assert.deepEqual(base.environment, head.environment);
  assert.deepEqual(base.workload, head.workload);
  assert.deepEqual(
    Object.keys(base.metrics).sort(),
    Object.keys(head.metrics).sort(),
  );
  const rows = Object.entries(base.metrics).map(([key, before]) => {
    const after = head.metrics[key];
    assert(after !== undefined);
    const change =
      before > 0 ? ((after / before - 1) * 100).toFixed(1) + "%" : "—";
    return `| ${key} | ${before.toFixed(3)} | ${after.toFixed(3)} | ${change} |`;
  });
  return [
    `## stubd ${head.workload.suite} benchmarks`,
    `Base \`${base.sha}\` → head \`${head.sha}\``,
    "Informational single-run deltas. Higher requests/s is better. Small samples and RSS are noisy.",
    `\`${JSON.stringify(head.environment)}\``,
    `\`${JSON.stringify(head.workload)}\``,
    "",
    "| Metric | Base | Head | Change |",
    "| --- | ---: | ---: | ---: |",
    ...rows,
  ].join("\n");
}

if (import.meta.main) {
  const read = async (path: string) =>
    Schema.decodeUnknownSync(Result)(await Bun.file(path).json());
  console.log(compare(await read("base.json"), await read("head.json")));
}
