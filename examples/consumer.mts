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
const created = Http.post("/items").pipe(
  Rule.respond(
    Response.json({ id: 1 }).pipe(
      Response.status(201),
      Response.header("X-Id", "1"),
    ),
  ),
);
const post = await api.post("/items", {
  status: 201,
  json: { id: 1 },
  headers: { "X-Id": "1" },
});
assert.equal((await api.use(created)).action, "unchanged");
await api.capture(true);
const reply = await fetch(post.url, { method: "POST", body: "sample" });
assert.equal((await api.waitFor({ path: "/items" })).body, "sample");
assert.equal((await api.requests({ method: "POST" })).length, 1);
await api.verify({ path: "/items", times: 1 });
await api.clear();
await api.capture(false);
assert.equal(reply.status, 201);
assert.equal(reply.headers.get("x-id"), "1");
assert.deepEqual(await reply.json(), { id: 1 });
await api.delete("/items", { status: 204 });
assert.equal((await fetch(post.url, { method: "DELETE" })).status, 204);
export async function checkInvalidRules() {
  // @ts-expect-error text and JSON are mutually exclusive
  await api.post("/items", { text: "", json: null });
  // @ts-expect-error an empty response requires a status
  await api.put("/items", {});
  // @ts-expect-error each subsequent step must specify a response
  await api.get("/items", { status: 503, next: [{}] });
  // @ts-expect-error incomplete rules cannot be registered
  await api.use(draft);
  // @ts-expect-error a rule cannot be completed twice
  Rule.respond(rule, Response.text("again"));
  // @ts-expect-error wire data must be decoded before use
  await api.use(Rule.encode(rule));
}
const invalidIssues = await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const server = yield* Stubd.make();
      assert.equal((yield* server.use(restored)).action, "created");
      const other = yield* server.get("/hello", { text: "world" });
      assert.equal(
        yield* Effect.promise(() => fetch(other.url).then((r) => r.text())),
        "world",
      );
      yield* server.verify({ times: 1 });
      assert.equal((yield* server.waitFor({ path: "/hello" })).status, 200);
      assert.equal((yield* server.rules).rules.length, 1);
      yield* server.clear;
      assert.equal((yield* server.requests()).length, 0);
      const recovery = yield* server.get("/retry", {
        status: 503,
        next: [{ text: "ok", delayMs: 1 }],
      });
      for (const status of [503, 200]) {
        const reply = yield* Effect.promise(() => fetch(recovery.url));
        assert.equal(reply.status, status);
        yield* Effect.promise(() => reply.text());
      }
      const direct = Rule.respond(
        Http.post("/items"),
        Response.header(
          Response.status(Response.json({ id: 1 }), 201),
          "X-Id",
          "1",
        ),
      );
      yield* server.use(direct);
      assert.equal(
        (yield* server.post("/items", {
          json: { id: 1 },
          status: 201,
          headers: { "x-id": "1" },
        })).action,
        "unchanged",
      );
      yield* server.use(
        Rule.respond(Http.delete("/items"), Response.empty(204)),
      );
      const invalid = yield* server
        .post("/items", { status: 204, json: null })
        .pipe(Effect.flip);
      assert.equal(invalid._tag, "InvalidTarget");
      assert.equal(invalid.issues[0]?.code, "BODY_NOT_ALLOWED");
      assert.deepEqual(invalid.issues[0]?.path, ["response", "json"]);
      const conflict = yield* Stubd.make(api.port).pipe(Effect.flip);
      assert.equal(conflict._tag, "PortInUse");
      return invalid.issues;
    }),
  ),
);

await assert.rejects(api.post("/items", { status: 204, json: null }), {
  _tag: "InvalidTarget",
  issues: invalidIssues,
});
await assert.rejects(
  api.get("/items", { text: "ok", headers: { "Content-Encoding": "gzip" } }),
  { _tag: "InvalidTarget" },
);
const closing = api.close();
assert.equal(closing, api[Symbol.asyncDispose]());
await assert.rejects(api.get("/", { text: "late" }), { _tag: "ServerClosed" });
await closing;

import { Fixture } from "stubd/fixture";
const fixture = Fixture.define({
  version: 1,
  routes: [
    {
      method: "GET",
      path: "/products/:id",
      response: { json: { id: "{{params.id}}" } },
    },
  ],
});
await using shop = await stub({ fixture });
assert.deepEqual(await (await fetch(shop.url + "/products/42")).json(), {
  id: "42",
});
assert.equal((await shop.apply(await shop.export())).unchanged, 1);
