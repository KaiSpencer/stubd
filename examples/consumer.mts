import assert from "node:assert/strict";
import { Effect } from "effect";
import { stub } from "stubd";
import { Stubd } from "stubd/effect";

await using api = await stub();
const route = await api.get("/hello", { text: "hello" });
assert.equal(await (await fetch(route.url)).text(), "hello");
await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const server = yield* Stubd.make();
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
