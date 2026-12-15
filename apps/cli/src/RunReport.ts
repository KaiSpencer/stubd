import type { Trace } from "@stubd/core/engine";
import { Schema } from "effect";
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
export function counters(fixture: FixtureData, strict: boolean) {
  const routes = new Map<
    string,
    Counter & {
      index: number;
      method: Method;
      name?: string;
      expected: number;
    }
  >();
  const misses: Counter = { actual: 0 };
  function observe(trace: Trace, status: number) {
    const winner =
      trace.ruleId === undefined ? undefined : routes.get(trace.ruleId);
    if (winner) {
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
      actual: 0,
    });
  }
  function report(childExitCode: number) {
    const checks: Array<(typeof RunReport.Type)["checks"][number]> = [];
    for (const { mismatch, ...check } of routes.values()) {
      checks.push(
        Route.make({
          ...check,
          passed: check.actual === check.expected,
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
      const reason = check.mismatch
        ? "\n  " +
          (check._tag === "Route"
            ? "Last rejected candidate: "
            : "Last unmatched request: ") +
          check.mismatch
        : "";
      return `stubd: ${check.passed ? "PASS" : "FAIL"} ${label}: expected ${check.expected}, received ${check.actual}${last}${reason}`;
    })
    .join("\n");
}
