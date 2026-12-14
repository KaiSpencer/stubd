import { expect, test } from "bun:test";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { deadline, testEffect } from "../contracts/effect";
import { registration, toolSuccess } from "./Protocol";
import { checkCoverage, expand, select } from "./targets";

const result = {
  _tag: "Registered",
  ruleId: "r1",
  port: 12345,
  url: "http://127.0.0.1:12345/hello",
  action: "created",
};
test("all drivers enforce the public registration schema", () => {
  expect(registration(result)._tag).toBe("Registered");
  expect(() => registration({ ...result, _tag: "Bogus" })).toThrow();
  expect(() => registration({ ...result, port: "12345" })).toThrow();
});
test("MCP success requires matching text and structured data and a successful tool outcome", () => {
  const reply = {
    content: [{ type: "text", text: JSON.stringify(result) }],
    structuredContent: result,
  };
  expect(toolSuccess(reply)).toEqual(result);
  expect(() => toolSuccess({ ...reply, isError: true })).toThrow();
  expect(() =>
    toolSuccess({ ...reply, structuredContent: { ...result, port: 4567 } }),
  ).toThrow();
  expect(() => toolSuccess({ structuredContent: result })).toThrow();
});
test("selection rejects missing targets, invalid names and unexecuted contracts", () => {
  expect(() => select("bogus")).toThrow();
  expect(() => expand(["js", "js"])).toThrow();
  expect(() => checkCoverage(["js"], new Map())).toThrow("No contracts");
  expect(() =>
    checkCoverage(["js"], new Map([["route", { js: "pending" }]])),
  ).toThrow("did not run");
  expect(() =>
    checkCoverage(["js"], new Map([["route", { js: "1ms" }]])),
  ).not.toThrow();
});
testEffect(
  "a test deadline interrupts the fiber and waits for its cleanup",
  TestClock.layer(),
  Effect.gen(function* () {
    const ready = yield* Deferred.make<void>();
    let finalized = false;
    const program = Effect.gen(function* () {
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          finalized = true;
        }),
      );
      yield* Deferred.succeed(ready, undefined);
      return yield* Effect.never;
    });
    const fiber = yield* Effect.forkChild(
      deadline(program, 50).pipe(Effect.flip),
    );
    yield* Deferred.await(ready);
    yield* TestClock.adjust(50);
    expect((yield* Fiber.join(fiber))._tag).toBe("TimeoutError");
    expect(finalized).toBeTrue();
  }),
);
