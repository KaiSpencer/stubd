import type { Trace } from "@stubd/core/engine";
import { type Clock, Schema } from "effect";
import { Method, type FixtureData } from "@stubd/core";

const count = {
  expected: Schema.Int,
  actual: Schema.Int,
  passed: Schema.Boolean,
  lastStatus: Schema.optionalKey(Schema.Int),
  mismatch: Schema.optionalKey(Schema.String),
};
const Route = Schema.TaggedStruct("Route", {
  index: Schema.Int,
  name: Schema.optionalKey(Schema.String),
  method: Method,
  minIntervalMs: Schema.optionalKey(Schema.Int),
  shortestIntervalMs: Schema.optionalKey(Schema.Int),
  ...count,
});
const Unmatched = Schema.TaggedStruct("Unmatched", count);
export const RunReport = Schema.TaggedStruct("RunReport", {
  childExitCode: Schema.Int,
  exitCode: Schema.Int,
  checks: Schema.Array(Schema.Union([Route, Unmatched])),
});
export type RunReport = typeof RunReport.Type;

type Counter = { actual: number; lastStatus?: number; mismatch?: string };

// Keep evidence per checked rule, independent of request history eviction.
export function counters(
  fixture: FixtureData,
  strict: boolean,
  clock: Clock.Clock,
) {
  const routes = new Map<
    string,
    Counter & {
      index: number;
      method: Method;
      name?: string;
      expected: number;
      minIntervalMs?: number;
      shortestIntervalMs?: number;
      previousNanos?: bigint;
    }
  >();
  const misses: Counter = { actual: 0 };
  function observe(trace: Trace, status: number) {
    const winner =
      trace.ruleId === undefined ? undefined : routes.get(trace.ruleId);
    if (winner) {
      if (winner.minIntervalMs !== undefined) {
        const now = clock.currentTimeNanosUnsafe();
        if (winner.previousNanos !== undefined) {
          const gap = Number((now - winner.previousNanos) / 1_000_000n);
          winner.shortestIntervalMs = Math.min(
            winner.shortestIntervalMs ?? gap,
            gap,
          );
        }
        winner.previousNanos = now;
      }
      winner.actual++;
      winner.lastStatus = status;
      // An expected first attempt is not evidence of a malformed retry.
      if (winner.actual <= winner.expected) return;
    } else if (strict && trace.ruleId === undefined) {
      misses.actual++;
      misses.lastStatus = status;
      misses.mismatch = trace.explanations.join("; ") || "No matching route";
    }
    for (const { ruleId, reason } of trace.rejected ?? []) {
      const counter = routes.get(ruleId);
      if (counter) counter.mismatch = reason;
    }
  }
  function register(index: number, id: string) {
    const route = fixture.routes[index];
    if (!route?.expect) return;
    routes.set(id, {
      index,
      method: route.method,
      ...(route.name ? { name: route.name } : {}),
      expected: route.expect.times,
      ...(route.expect.minIntervalMs !== undefined
        ? { minIntervalMs: route.expect.minIntervalMs }
        : {}),
      actual: 0,
    });
  }
  function report(childExitCode: number) {
    const checks: Array<(typeof RunReport.Type)["checks"][number]> = [];
    for (const {
      mismatch,
      previousNanos: _previous,
      ...check
    } of routes.values()) {
      checks.push(
        Route.make({
          ...check,
          passed:
            check.actual === check.expected &&
            (check.minIntervalMs === undefined ||
              (check.shortestIntervalMs ?? 0) >= check.minIntervalMs),
          ...(check.actual < check.expected && mismatch ? { mismatch } : {}),
        }),
      );
    }
    if (strict)
      checks.push(
        Unmatched.make({ ...misses, expected: 0, passed: misses.actual === 0 }),
      );
    return RunReport.make({
      childExitCode,
      exitCode:
        childExitCode || (checks.every((check) => check.passed) ? 0 : 2),
      checks,
    });
  }
  return { observe, register, report };
}

export function renderReport(report: RunReport) {
  return report.checks
    .map((check) => {
      const label =
        check._tag === "Unmatched"
          ? "unmatched requests"
          : check.method + " " + (check.name ?? "routes[" + check.index + "]");
      const last =
        !check.passed && check.lastStatus !== undefined
          ? " (last response " + check.lastStatus + ")"
          : "";
      const timing =
        check._tag === "Route" && check.minIntervalMs !== undefined
          ? "\n  Minimum interval: " +
            check.minIntervalMs +
            " ms, shortest observed: " +
            (check.shortestIntervalMs === undefined
              ? "fewer than two matches"
              : check.shortestIntervalMs + " ms")
          : "";
      const reason = check.mismatch
        ? "\n  " +
          (check._tag === "Route"
            ? "Last rejected candidate: "
            : "Last unmatched request: ") +
          check.mismatch
        : "";
      return `stubd: ${check.passed ? "PASS" : "FAIL"} ${label}: expected ${check.expected}, received ${check.actual}${last}${timing}${reason}`;
    })
    .join("\n");
}
