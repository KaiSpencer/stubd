import { compileMatcher } from "../../packages/core/src/CompiledMatcher";
import { candidates, order } from "../../packages/core/src/Precedence";
import { responseSteps } from "../../packages/core/src/ResponseSteps";

import { expect, test } from "bun:test";
import { Deferred, Effect, Fiber, HashMap, Layer } from "effect";
import { exactRule } from "../../packages/core/src";
import * as Engine from "../../packages/core/src/Engine";
import { testEffect } from "./effect";

const plan = { status: 503, next: [{ status: 201 }, { status: 200 }] } as const;
const payment = (path: string, priority = 0) =>
  exactRule("POST", Engine.Path.make(path), plan, {
    json: { paid: true },
    priority,
  });
const request = {
  method: "POST",
  target: "/orders/1",
  headers: { "content-type": "application/json" },
};
const paid = {
  headers: request.headers,
  bodyKnown: true,
  json: { paid: true },
};

testEffect(
  "the first completed matching read reserves the first response",
  Layer.empty,
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    yield* engine.register(payment("/orders/:id"));
    const started = yield* Deferred.make<void>();
    const resume = yield* Deferred.make<Engine.Evidence>();
    const slow = yield* Effect.forkChild(
      engine.resolve(
        request,
        Effect.gen(function* () {
          yield* Deferred.succeed(started, undefined);
          return yield* Deferred.await(resume);
        }),
      ),
    );
    yield* Deferred.await(started);
    expect(
      yield* engine.resolve(
        request,
        Effect.succeed({ ...paid, json: { paid: false } }),
      ),
    ).toEqual({ _tag: "Unmatched" });
    expect(yield* engine.resolve(request, Effect.succeed(paid))).toMatchObject({
      response: { status: 503 },
    });
    yield* Deferred.succeed(resume, paid);
    expect(yield* Fiber.join(slow)).toMatchObject({
      response: { status: 201 },
    });
    expect(yield* engine.rules).toMatchObject([{ status: 200 }]);
  }),
);

testEffect(
  "renaming a parameter or changing priority resets progress under the same rule ID",
  Layer.empty,
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    const { ruleId } = yield* engine.save(payment("/orders/:id"));
    for (const replacement of [
      payment("/orders/:order"),
      payment("/orders/:order", 1),
    ]) {
      yield* engine.resolve(request, Effect.succeed(paid));
      expect(yield* engine.rules).toMatchObject([{ status: 201 }]);
      expect(yield* engine.save(replacement)).toEqual({
        action: "updated",
        ruleId,
      });
      expect(yield* engine.rules).toMatchObject([{ status: 503, ruleId }]);
    }
  }),
);

const ranked = (
  sequence: number,
  path: string,
  options: Engine.MatchOptions = {},
) => ({
  ...compileMatcher(
    exactRule("POST", Engine.Path.make(path), plan, options).match,
  ),
  sequence,
});

test("identity ignores parameter labels and priority but distinguishes literals and conditions", () => {
  const a = ranked(1, "/orders/:id", {
    headers: { "X-Mode": "test" },
    priority: 2,
  });
  const b = ranked(2, "/orders/:order", { headers: { "x-mode": "test" } });
  expect(a.bucket).toBe(b.bucket);
  expect(a.identity).toBe(b.identity);
  expect(a.summary).toEqual(["header.x-mode"]);
  expect(a.identity).not.toBe(
    ranked(3, "/orders/:id", { headers: { "x-mode": "live" } }).identity,
  );
  expect(ranked(4, "/:/:id").identity).not.toBe(ranked(5, "/:id/:").identity);
});

test("precedence compares priority, parameter count, condition weight, exact JSON and creation order", () => {
  const path = "/orders/1";
  const entries = [
    ranked(1, "/orders/:id", { priority: 1 }),
    ranked(2, path, { json: { nested: { a: 1, b: 2 } } }),
    ranked(3, path, { jsonExact: { a: 1 } }),
    ranked(4, path, { json: { a: 1 } }),
    ranked(5, path, { headers: { a: "1" } }),
    ranked(6, "/orders/:id", { query: { a: ["1", "2"] } }),
  ];
  expect(entries.sort(order).map((e) => e.sequence)).toEqual([
    1, 2, 3, 5, 4, 6,
  ]);
});

test("candidate merge interleaves sorted buckets and filters unrelated templates", () => {
  const high = ranked(1, "/orders/:id", { priority: 2 });
  const other = ranked(2, "/users/:id", { priority: 1 });
  const low = ranked(3, "/orders/:id");
  const literal = ranked(4, "/orders/1");
  const last = ranked(5, "/orders/1", { priority: -1 });
  const rules = HashMap.make(
    [high.bucket, [high, other, low]],
    [literal.bucket, [literal, last]],
  );
  expect(candidates(rules, "POST", literal.path)).toEqual([
    high,
    literal,
    low,
    last,
  ]);
});

test("peeking is read-only and reservations repeat the final response per cursor", () => {
  const { behavior } = payment("/orders/:id");
  const steps = responseSteps(behavior);
  const independent = responseSteps(behavior);
  expect(steps.peek().status).toBe(503);
  expect(Array.from({ length: 4 }, () => steps.reserve().status)).toEqual([
    503, 201, 200, 200,
  ]);
  expect(independent.peek().status).toBe(503);
});
