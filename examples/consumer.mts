import assert from "node:assert/strict";
import { Effect } from "effect";
import { stub, Http, Rule, Response } from "stubd";
import { Stubd } from "stubd/effect";

await using api = await stub();
const route = await api.get("/hello", { text: "hello" });
assert.equal(await (await fetch(route.url)).text(), "hello");
const draft = Http.get("/hello");
const rule = draft.pipe(Rule.respond(Response.text("hello")));
const restored = Rule.decode(JSON.parse(JSON.stringify(Rule.encode(rule))));
assert.equal((await api.use(restored)).action, "unchanged");
assert.equal(
  (await api.use(Rule.respond(draft, Response.text("world")))).action,
  "updated",
);
assert.equal(await (await fetch(route.url)).text(), "world");
export async function checkInvalidRules() {
  // @ts-expect-error incomplete rules cannot be registered
  await api.use(draft);
  // @ts-expect-error a rule cannot be completed twice
  Rule.respond(rule, Response.text("again"));
  // @ts-expect-error wire data must be decoded before use
  await api.use(Rule.encode(rule));
}
await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const server = yield* Stubd.make();
      assert.equal((yield* server.use(restored)).action, "created");
      const other = yield* server.get("/hello", { text: "world" });
      assert.equal(
        yield* Effect.promise(() => fetch(other.url).then((r) => r.text())),
        "world",
      );
      const conflict = yield* Stubd.make(api.port).pipe(Effect.flip);
      assert.equal(conflict._tag, "PortInUse");
    }),
  ),
);

const closing = api.close();
assert.equal(closing, api[Symbol.asyncDispose]());
await assert.rejects(api.get("/", { text: "late" }), { _tag: "ServerClosed" });
await closing;
