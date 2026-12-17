import type { Trace } from "./Engine.js";
import { type Clock, Schema } from "effect";
import { Method, checkBody, type Evidence } from "./Matcher.js";
import type { FixtureData } from "./Fixture.js";

const count = {
  expected: Schema.Int,
  actual: Schema.Int,
  passed: Schema.Boolean,
  lastStatus: Schema.optionalKey(Schema.Int),
  mismatch: Schema.optionalKey(Schema.String),
};
const ConsistencyFailure = Schema.Struct({
  attempt: Schema.Int,
  reason: Schema.Literals([
    "Missing header",
    "Changed header",
    "Invalid or unavailable JSON",
    "Changed JSON",
  ]),
  header: Schema.optionalKey(Schema.String),
});
const Route = Schema.TaggedStruct("Route", {
  index: Schema.Int,
  name: Schema.optionalKey(Schema.String),
  method: Method,
  minIntervalMs: Schema.optionalKey(Schema.Int),
  shortestIntervalMs: Schema.optionalKey(Schema.Int),
  after: Schema.optionalKey(Schema.String),
  outOfOrder: Schema.optionalKey(Schema.Boolean),
  maxRetries: Schema.optionalKey(Schema.Int),
  pendingJson: Schema.optionalKey(Schema.Int),
  consistencyFailure: Schema.optionalKey(ConsistencyFailure),
  failedRetry: Schema.optionalKey(Schema.Int),
  requiredWaitMs: Schema.optionalKey(Schema.Int),
  observedWaitMs: Schema.optionalKey(Schema.Int),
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

function comparisons(names: readonly string[], sameJson: boolean) {
  const headers = new Map<string, string>();
  let baseline: { attempt: number; json: Schema.Json } | undefined;
  let pending = 0;
  let failure: typeof ConsistencyFailure.Type | undefined;
  function fail(issue: typeof ConsistencyFailure.Type) {
    if (!failure || issue.attempt < failure.attempt) failure = issue;
  }
  function begin(attempt: number, fields: Evidence["headers"]) {
    for (const header of names) {
      const key = header.toLowerCase();
      const value = fields[key];
      if (!Object.hasOwn(fields, key) || value === undefined)
        fail({ attempt, reason: "Missing header", header });
      else if (attempt === 1) headers.set(key, value);
      else if (headers.get(key) !== value)
        fail({ attempt, reason: "Changed header", header });
    }
    if (!sameJson || failure) return;
    pending++;
    return (body: Evidence) => {
      pending--;
      if (body.json === undefined) {
        fail({ attempt, reason: "Invalid or unavailable JSON" });
        return;
      }
      // Uploads can finish out of order. Keep the earliest completed match
      // as reference and attribute a difference to the later decision.
      if (baseline && checkBody({ jsonExact: baseline.json }, body))
        fail({
          attempt: Math.max(attempt, baseline.attempt),
          reason: "Changed JSON",
        });
      if (!baseline || attempt < baseline.attempt)
        baseline = { attempt, json: body.json };
    };
  }
  return { begin, result: () => ({ failure, pending }) };
}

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
      after?: string;
      outOfOrder?: boolean;
      maxRetries?: number;
      backoffMs?: readonly number[];
      compare?: ReturnType<typeof comparisons>;
      ready?: bigint;
      failedRetry?: number;
      requiredWaitMs?: number;
      observedWaitMs?: number;
    }
  >();
  const names = new Map<string, string>();
  const seen = new Set<string>();
  const misses: Counter = { actual: 0 };
  function observe(
    trace: Trace,
    status: number,
    arrival = clock.currentTimeNanosUnsafe(),
    headers: Evidence["headers"] = {},
  ) {
    const winner =
      trace.ruleId === undefined ? undefined : routes.get(trace.ruleId);
    const name = trace.ruleId && names.get(trace.ruleId);
    if (winner?.after && !seen.has(winner.after)) winner.outOfOrder = true;
    if (name) seen.add(name);
    let inspect: ((body: Evidence) => void) | undefined;
    let ready: (() => void) | undefined;
    if (winner) {
      if (winner.backoffMs) {
        const attempt = winner.actual;
        const required =
          winner.backoffMs[Math.min(attempt - 1, winner.backoffMs.length - 1)];
        if (required && !winner.failedRetry) {
          const gap =
            winner.ready === undefined || winner.ready > arrival
              ? undefined
              : Number((arrival - winner.ready) / 1_000_000n);
          if (gap === undefined || gap < required) {
            winner.failedRetry = attempt;
            winner.requiredWaitMs = required;
            if (gap !== undefined) winner.observedWaitMs = gap;
          }
        }
        delete winner.ready;
        ready = () => {
          if (winner.actual === attempt + 1)
            winner.ready = clock.currentTimeNanosUnsafe();
        };
      }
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
      inspect = winner.compare?.begin(winner.actual, headers);
      winner.lastStatus = status;
      // An expected first attempt is not evidence of a malformed retry.
      if (winner.actual <= winner.expected) return { ready, inspect };
    } else if (strict && trace.ruleId === undefined) {
      misses.actual++;
      misses.lastStatus = status;
      misses.mismatch = trace.explanations.join("; ") || "No matching route";
    }
    for (const { ruleId, reason } of trace.rejected ?? []) {
      const counter = routes.get(ruleId);
      if (counter) counter.mismatch = reason;
    }
    return { ready, inspect };
  }
  function register(index: number, id: string) {
    const route = fixture.routes[index];
    if (route?.name) names.set(id, route.name);
    if (!route?.expect) return;
    routes.set(id, {
      index,
      method: route.method,
      ...(route.name ? { name: route.name } : {}),
      expected: route.expect.times ?? (route.expect.maxRetries ?? 0) + 1,
      ...(route.expect.maxRetries !== undefined
        ? { maxRetries: route.expect.maxRetries }
        : {}),
      ...(route.expect.after ? { after: route.expect.after } : {}),
      ...(route.expect.backoffMs ? { backoffMs: route.expect.backoffMs } : {}),
      ...(route.expect.minIntervalMs !== undefined
        ? { minIntervalMs: route.expect.minIntervalMs }
        : {}),
      ...(route.expect.sameHeaders || route.expect.sameJson
        ? {
            compare: comparisons(
              route.expect.sameHeaders ?? [],
              !!route.expect.sameJson,
            ),
          }
        : {}),
      actual: 0,
    });
  }
  function report(childExitCode: number, includeMisses = strict) {
    const checks: Array<(typeof RunReport.Type)["checks"][number]> = [];
    for (const {
      mismatch,
      previousNanos: _previous,
      ready: _ready,
      compare,
      backoffMs: _backoff,
      ...check
    } of routes.values()) {
      const result = compare?.result();
      checks.push(
        Route.make({
          ...(result?.failure ? { consistencyFailure: result.failure } : {}),
          ...(result?.pending ? { pendingJson: result.pending } : {}),
          ...check,
          passed:
            (check.maxRetries === undefined
              ? check.actual === check.expected
              : check.actual >= 1 && check.actual <= check.expected) &&
            !check.outOfOrder &&
            !check.failedRetry &&
            !result?.failure &&
            !result?.pending &&
            (check.minIntervalMs === undefined ||
              (check.shortestIntervalMs ?? 0) >= check.minIntervalMs),
          ...(check.actual < check.expected && mismatch ? { mismatch } : {}),
        }),
      );
    }
    if (includeMisses)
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
