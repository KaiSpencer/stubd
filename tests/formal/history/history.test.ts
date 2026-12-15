import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { makeHistory } from "../../../packages/runtime/src/History";
import { historyCapacity } from "../../../packages/runtime/src/Limits";
import { testEffect } from "../../contracts/effect";
import { trace } from "../spock";

const row = {
  method: "POST",
  path: "/",
  headers: {},
  headersTruncated: false,
  status: 200,
  matched: true,
  capture: "off",
} as const;
const live = { ...row, bodyKnown: true, json: null };

for (const cancel of [false, true]) {
  testEffect(
    cancel ? "cancel releases demand" : "only fresh uploads wake a waiter",
    TestClock.layer(),
    Effect.gen(function* () {
      const history = yield* makeHistory;
      const run = trace("history");
      const old = yield* history.begin;
      const observe = Effect.fnUntraced(function* (action: string) {
        const { requests, dropped } = yield* history.requests();
        run.observe(action, {
          size: requests.length,
          dropped,
          waiting: old.requiresBody(row, row),
        });
      });
      yield* observe("init");
      const waiter = yield* Effect.forkChild(
        history.waitFor({ jsonExact: null }),
        { startImmediately: true },
      );
      yield* observe("wait");
      if (cancel) {
        yield* Fiber.interrupt(waiter);
        yield* observe("cancel");
      }
      yield* history.clear;
      yield* observe("clear");
      yield* old.append(row, live);
      yield* observe("upload");
      yield* (yield* history.begin).append(row, live);
      if (!cancel) yield* Fiber.join(waiter);
      yield* observe("record");
      const result = yield* Effect.result(
        history.requests({
          headers: { "x-required": "yes" },
          query: { mode: "test" },
        }),
      );
      run.observe("filter", { incomplete: result._tag === "Failure" });
      run.check();
    }),
  );
}

testEffect(
  "overflow evicts one row and clear resets dropped count",
  TestClock.layer(),
  Effect.gen(function* () {
    const history = yield* makeHistory;
    const run = trace("history");
    const observe = Effect.fnUntraced(function* (action: string) {
      const { requests, dropped } = yield* history.requests();
      run.observe(action, { size: requests.length, dropped });
    });
    yield* observe("init");
    for (let i = 0; i <= historyCapacity; i++) {
      yield* (yield* history.begin).append(row);
      yield* observe("record");
    }
    yield* history.clear;
    yield* observe("clear");
    run.check();
  }),
);
