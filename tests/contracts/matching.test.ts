import { test } from "bun:test";
import { expect, test as apiTest } from "stubd/bun";
import { rejects } from "node:assert/strict";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { Http, Rule, Response as Reply, stub } from "stubd";
import * as Engine from "../../packages/core/src/Engine";
import { webAdapter } from "../../packages/platform-web/src";
import { testEffect } from "./effect";

test("literal segments, priority, stable updates, and repeated decoded query values", async () => {
  await using api = await stub();
  const fallback = await api.get("/orders/:id/items", { status: 403 });
  const match = {
    query: { tag: ["a b", "b", "b"], empty: "" },
    headers: { "X-Mode": " test " },
  };
  const rule = await api.get("/orders/:id/items", { status: 201 }, match);
  const get = async (id = "42", query = "empty=&tag=b&tag=a+b&tag=b&extra=1") =>
    (
      await fetch(`${api.url}/orders/${id}/items?${query}`, {
        headers: { "x-mode": "test" },
      })
    ).status;
  expect(await get()).toBe(201);
  expect(await get("42", "empty=&tag=a+b&tag=b&extra=1")).toBe(403);
  expect(await get("%2F")).toBe(201);
  expect(await get("")).toBe(404);
  expect(await get("a/b")).toBe(404);
  expect(
    await api.get(
      "/orders/:id/items",
      { status: 201 },
      {
        headers: { "x-mode": "test" },
        query: { empty: "", tag: ["b", "b", "a b"] },
      },
    ),
  ).toMatchObject({ ruleId: rule.ruleId, action: "unchanged" });
  await api.get("/orders/42/items", { status: 202 });
  expect(await get()).toBe(202);
  expect(
    await api.get(
      "/orders/:id/items",
      { status: 203 },
      { ...match, priority: 5 },
    ),
  ).toMatchObject({ ruleId: rule.ruleId, action: "updated" });
  expect(await get()).toBe(203);
  await api.verify({ ruleId: fallback.ruleId, times: 1 });
  await api.verify({
    ruleId: rule.ruleId,
    path: "/orders/:id/items",
    times: 3,
  });
});
test("body conditions are immutable, structural, bounded and independent of capture", async () => {
  await using api = await stub();
  const { url } = await api.post("/pay", { status: 400 });
  const data = { customer: { id: 1 }, cards: [{ value: null }] };
  const draft = Http.post("/pay").pipe(
    Http.json(data),
    Rule.respond(Reply.empty(402)),
  );
  const saved = Rule.decode(JSON.parse(JSON.stringify(Rule.encode(draft))));
  const subset = await api.use(saved);
  const exact = await api.post("/pay", { status: 201 }, { jsonExact: data });
  data.customer.id = 2;
  const post = async (
    body: string,
    type = "application/problem+json; charset=utf-8",
  ) =>
    (
      await fetch(url, {
        method: "POST",
        headers: { "content-type": type },
        body,
      })
    ).status;
  const input = '{"cards":[{"value":null}],"customer":{"id":1}}';
  expect(await post(input)).toBe(201);
  expect(await post(input.replace('"id":1', '"id":1,"extra":true'))).toBe(402);
  expect(await post(input.replace("null", 'null,"extra":true'))).toBe(400);
  expect(await post(input.replace("1", '"1"'))).toBe(400);
  expect(await post(input, "text/plain")).toBe(400);
  expect(await post("{")).toBe(400);
  expect(await post(" ".repeat(16385))).toBe(413);
  await api.verify({ ruleId: exact.ruleId, times: 1 });
  await api.verify({ ruleId: subset.ruleId, times: 1 });
  await rejects(api.verify({ json: { other: 0 }, times: 0 }), {
    _tag: "HistoryIncomplete",
  });
  await rejects(
    api.post("/pay", { status: 201 }, { json: null, jsonExact: null }),
    { _tag: "InvalidTarget" },
  );
  expect(
    (await api.requests()).every(
      (r) => r.capture === "off" && r.body === undefined,
    ),
  ).toBeTrue();
});
test("live waits use transient data, explanations retain no values, capture is explicit", async () => {
  await using api = await stub();
  const opts = {
    query: { mode: "private" },
    headers: { "X-Key": "private" },
    json: { card: "private" },
  };
  const { url } = await api.post("/orders", { status: 201 }, opts);
  const send = (value: string) =>
    fetch(url + "?mode=private", {
      method: "POST",
      headers: { "X-Key": "private", "content-type": "application/json" },
      body: JSON.stringify({ card: value }),
    });
  const wait = api.waitFor({
    ...opts,
    json: { card: "secret" },
    timeoutMs: 2000,
  });
  expect((await send("secret")).status).toBe(404);
  expect((await wait).capture).toBe("off");
  const rows = await api.requests({ explain: true });
  expect(rows[0]?.explanations).toEqual(["r1 JSON mismatch: $.card"]);
  expect(JSON.stringify(rows)).not.toMatch(/secret|private/);
  await rejects(api.requests({ headers: opts.headers }), {
    _tag: "HistoryIncomplete",
  });
  await rejects(api.verify({ query: opts.query, times: 0 }), {
    _tag: "HistoryIncomplete",
  });
  await api.clear();
  await api.capture(true, { headers: ["X-Key"], query: true });
  expect((await send("private")).status).toBe(201);
  await api.verify({ ...opts, times: 1 });
  expect((await api.waitFor(opts)).body).toEqual(opts.json);
});
testEffect(
  "in-flight resolution pins its rules and Fetch fails closed without consuming the body",
  Layer.empty,
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    const rule = (text: string) =>
      Http.post("/pay").pipe(Http.json(null), Rule.respond(Reply.text(text)));
    yield* engine.register(rule("before"));
    const started = yield* Deferred.make<void>();
    const resume = yield* Deferred.make<void>();
    const read = Effect.gen(function* () {
      yield* Deferred.succeed(started, undefined);
      yield* Deferred.await(resume);
      return { headers: {}, bodyKnown: true, json: null };
    });
    const headers = { "content-type": "application/json" };
    const fiber = yield* Effect.forkChild(
      engine.resolve({ method: "POST", target: "/pay", headers }, read),
    );
    yield* Deferred.await(started);
    yield* engine.register(rule("after"));
    yield* Deferred.succeed(resume, undefined);
    expect(yield* Fiber.join(fiber)).toMatchObject({
      response: { body: { text: "before" } },
    });
    const request = new Request("https://example.org/pay", {
      headers,
      method: "POST",
      body: "null",
    });
    expect(
      (yield* Effect.flip(webAdapter(request.url, engine.resolve)(request)))
        ._tag,
    ).toBe("BodyUnavailable");
    expect(request.bodyUsed).toBeFalse();
  }),
);

apiTest(
  "a tie uses creation order and replacing an older rule keeps its rank",
  async ({ api }) => {
    const a = { query: { a: "1" } };
    const b = { query: { b: "2" } };
    const { url } = await api.get("/search", { status: 200 }, a);
    await api.get("/search", { status: 201 }, b);
    await api.get("/search", { status: 202 }, a);
    const target = url + "?a=1&b=2";
    expect((await fetch(target)).status).toBe(201);
    await api.get("/search", { status: 203 }, { query: { a: "1", b: "2" } });
    expect((await fetch(target)).status).toBe(203);
    await expect(api).toHaveReceived("GET", "/search", { times: 2 });
  },
);

testEffect(
  "unrelated body rules stay lazy and all eligible rules share one read",
  Layer.empty,
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    for (const id of [1, 2, 3]) {
      yield* engine.register(
        Http.post("/items").pipe(
          Http.query({ mode: "test" }),
          Http.json({ id }),
          Rule.respond(Reply.empty(200 + id)),
        ),
      );
    }
    const headers = { "content-type": "application/json" };
    let reads = 0;
    const read = Effect.sync(() => {
      reads++;
      return { headers, bodyKnown: true, json: { id: 1 } };
    });
    const resolve = (target: string) =>
      engine.resolve({ method: "POST", target, headers }, read);
    expect((yield* resolve("/items"))._tag).toBe("Unmatched");
    expect(reads).toBe(0);
    expect(yield* resolve("/items?mode=test")).toMatchObject({
      response: { status: 201 },
    });
    expect(reads).toBe(1);
  }),
);

apiTest(
  "only the winning rule advances its response sequence",
  async ({ api }) => {
    const path = "/orders/:id";
    const fallback = await api.post(path, {
      status: 403,
      next: [{ status: 401 }],
    });
    const match = { query: { mode: "test" }, json: { paid: true } };
    const plan = { status: 503, next: [{ status: 201, delayMs: 1 }] } as const;
    const paid = await api.post(path, plan, match);
    const post = async (id: number, value: boolean) =>
      (
        await fetch(api.url + "/orders/" + id + "?mode=test", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ paid: value }),
        })
      ).status;
    expect(await post(1, false)).toBe(403);
    expect(await post(2, true)).toBe(503);
    expect(await api.post(path, plan, match)).toMatchObject({
      action: "unchanged",
      ruleId: paid.ruleId,
    });
    expect(await post(3, true)).toBe(201);
    expect(await post(4, false)).toBe(401);
    await api.verify({ ruleId: paid.ruleId, times: 2 });
    await api.verify({ ruleId: fallback.ruleId, times: 2 });
    expect(
      await api.post(path, { status: 503, next: [{ status: 202 }] }, match),
    ).toMatchObject({ action: "updated", ruleId: paid.ruleId });
    expect(await post(5, true)).toBe(503);
    expect(await post(6, true)).toBe(202);
    await expect(api).toHaveNoUnmatchedRequests();
  },
);
