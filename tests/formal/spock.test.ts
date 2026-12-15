import { expect, test } from "bun:test";
import { trace } from "./spock";

test("trace validation rejects a stale stop that removes the replacement", () => {
  const run = trace("session");
  run.observe("init", { owner: 0 });
  run.observe("publish", { owner: 1 });
  run.observe("stop_a", { owner: 0 });
  run.observe("bind_b", { owner: 2 });
  run.observe("stop_a", { owner: 0 });
  expect(() => run.check()).toThrow(/no behavior of session matches line 5/);
});
