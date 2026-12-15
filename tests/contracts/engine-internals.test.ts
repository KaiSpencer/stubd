import { expect } from "bun:test";
import { Deferred, Effect, Fiber, Layer } from "effect";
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
