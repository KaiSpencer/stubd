import { expect, test } from "bun:test";
import { compare, percentiles, workload } from "../../benchmarks/Metrics";

test("nearest rank percentiles include the slowest small-sample request", () => {
  expect(percentiles(Array.from({ length: 100 }, (_, i) => 100 - i))).toEqual({
    p50Ms: 50,
    p95Ms: 95,
    p99Ms: 99,
  });
  expect(percentiles([3, 1]).p99Ms).toBe(3);
  expect(() => percentiles([])).toThrow();
});

test("comparison requires identical workloads, hosts and metric sets", () => {
  const base = {
    sha: "base",
    environment: { bun: "a" },
    workload: workload(false),
    metrics: { ms: 10, zero: 0 },
  };
  const head = { ...base, sha: "head", metrics: { ms: 8, zero: 1 } };
  expect(compare(base, head)).toContain("| ms | 10.000 | 8.000 | -20.0% |");
  expect(compare(base, head)).toContain("| zero | 0.000 | 1.000 | — |");
  expect(() => compare(base, { ...head, workload: workload(true) })).toThrow();
  expect(() => compare(base, { ...head, environment: { bun: "b" } })).toThrow();
  expect(() => compare(base, { ...head, metrics: {} })).toThrow();
  expect(base.workload.routes).not.toContain(10000);
  expect(workload(true).routes).toEqual([1, 100, 10000]);
});
