import { rejects } from "node:assert/strict";
import { expect, test } from "bun:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Clock, Deferred, Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  Fixture,
  FixtureSchema,
  jsonSchema,
  TemplateUuid,
} from "stubd/fixture";
import { stub } from "stubd";
import { Stubd } from "stubd/effect";
import { testEffect } from "./effect";
import * as Engine from "../../packages/core/src/Engine";
import { Path, exactRule, strict } from "../../packages/core/src";
import { counters, renderReport } from "../../apps/cli/src/RunReport";
import { tools } from "../../apps/cli/src/Mcp";

const user = {
  name: "user",
  method: "GET",
  path: "/users/:id",
  response: {
    json: { id: "{{params.id}}" },
    next: [{ status: 201, text: "again" }],
  },
} as const;
const fixture = { version: 1, routes: [user] } as const;
test("published schema, discovery and strict decoding agree on fixture structure", async () => {
  const doc = jsonSchema();
  expect(await Bun.file("apps/docs/public/schemas/v1.json").json()).toEqual(
    doc,
  );
  // Editors suggest every property they find in nested schema branches.
  const routeSchema = Schema.decodeUnknownSync(
    Schema.Struct({
      properties: Schema.Struct({
        routes: Schema.Struct({
          items: Schema.Struct({
            properties: Schema.Struct({ response: Schema.Json }),
          }),
        }),
      }),
    }),
  )(doc).properties.routes.items;
  expect(JSON.stringify(routeSchema.properties.response)).not.toContain(
    '"method"',
  );
  const ajv = new Ajv2020({ strictTypes: false, strictTuples: false });
  const validate = ajv.compile(doc);
  for (const example of doc.examples) {
    expect(validate(example)).toBe(true);
    expect(Fixture.encode(Fixture.decode(example))).toEqual(example);
  }
  for (const name of ["durablehooks", "payment", "registry"]) {
    const data: unknown = await Bun.file(
      "evals/" + name + ".stubd.json",
    ).json();
    expect(validate(data)).toBe(true);
    expect(data).toEqual(Fixture.encode(Fixture.decode(data)));
  }
  const start = ajv.compile(
    tools.find((t) => t.name === "start")?.inputSchema ?? false,
  );
  for (const [input, valid] of [
    [fixture, true],
    [
      {
        version: 1,
        routes: [{ ...user, expect: { times: 2, minIntervalMs: 1 } }],
      },
      true,
    ],
    [{ version: 1, routes: [{ ...user, expect: { times: 0 } }] }, true],
    [{ version: 1, routes: [] }, true],
    [{ ...fixture, version: 2 }, false],
    [{ ...fixture, unexpected: true }, false],
    ...[
      { expect: {} },
      { expect: { times: 1, minIntervalMs: 100 } },
      { expect: { times: 2, minIntervalMs: 0 } },
      { expect: { times: 2, minIntervalMs: 1.5 } },
      { expect: { times: -1 } },
      { expect: { times: 0.5 } },
      { expect: { times: "2" } },
      { expect: { times: 1, typo: true } },
      { method: "HEAD" },
      { path: "bad" },
      { method: "TRACE" },
      { response: { status: 204, json: 1 } },
      { response: { text: "x", json: 1 } },
      { response: { text: "x", next: [{}] } },
      { match: { json: null, jsonExact: null } },
      { name: "?" },
    ].map((o) => [{ version: 1, routes: [{ ...user, ...o }] }, false] as const),
  ] as const) {
    expect(validate(input), JSON.stringify(input)).toBe(valid);
    expect(start({ port: 0, fixture: input })).toBe(valid);
    expect(
      Schema.decodeUnknownResult(FixtureSchema)(input, strict)._tag ===
        "Success",
    ).toBe(valid);
  }
  expect(Fixture.encode(Fixture.define(fixture))).toEqual(fixture);
});
test("reject ambiguous identity, credentials and unsafe template paths", () => {
  for (const routes of [
    [
      user,
      { ...user, name: "another", path: "/users/:other", template: false },
    ],
    [user, { ...user, path: "/items/:id" }],
    ...[
      "{{params.missing}}",
      "{{headers.cookie}}",
      "{{headers.authorization}}",
      "{{body.__proto__}}",
      "{{body.constructor}}",
      "{{x",
      "{{body.a()}}",
    ].map((text) => [{ ...user, response: { text } }]),
  ])
    expect(() => Fixture.decode({ version: 1, routes })).toThrow();
});
test("real HTTP preserves JSON types, interpolates once and keeps history redacted", async () => {
  await using api = await stub();
  await api.post("/orders/:id", {
    template: true,
    json: {
      id: "{{params.id}}",
      array: "{{body.items}}",
      amount: "{{body.items.0.price}}",
      nil: "{{body.nil}}",
      query: "{{query.id}}",
      message: "ordered {{body.items.0.name}}",
      header: "{{headers.x-request-id}}",
      uuid: "{{uuid}}",
      now: "{{now}}",
    },
  });
  const send = (body: unknown) =>
    fetch(api.url + "/orders/42?id=a+b&id=c", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Request-Id": "req" },
      body: JSON.stringify(body),
    });
  const items = [{ name: "{{uuid}}", price: 3 }];
  const response = await send({ items, nil: null });
  const payload: unknown = await response.json();
  const { uuid, now } = Schema.decodeUnknownSync(
    Schema.Struct({ uuid: Schema.String, now: Schema.String }),
  )(payload);
  expect(uuid).toMatch(/^[\da-f-]{36}$/);
  expect(now).toMatch(/Z$/);
  expect(payload).toMatchObject({
    id: "42",
    array: items,
    amount: 3,
    nil: null,
    query: "a b",
    message: "ordered {{uuid}}",
    header: "req",
  });
  expect((await send({})).status).toBe(500);
  expect((await send("x".repeat(17000))).status).toBe(413);
  const rows = await api.requests({ explain: true });
  expect(rows[1]?.explanations).toContain("TEMPLATE_VALUE_MISSING");
  expect(rows[0]?.body).toBeUndefined();
  expect(rows[0]?.headers["x-request-id"]).toBe("[redacted]");
  await api.get("/literal", { text: "{{params.missing}}" });
  await using restored = await stub({ fixture: await api.export() });
  expect(await (await fetch(restored.url + "/literal")).text()).toBe(
    "{{params.missing}}",
  );
});
test("replace, merge, export, reset and remove preserve independent sequence progress", async () => {
  await using api = await stub({ fixture });
  const read = () => fetch(api.url + "/users/1").then((r) => r.status);
  expect(await read()).toBe(200);
  const extra = { ...user, name: "more", path: "/extra/:id" };
  const merged = await api.apply(
    { version: 1, routes: [extra] },
    { mode: "merge" },
  );
  expect(merged).toMatchObject({ created: 1, removed: 0 });
  await rejects(
    api.apply(
      { version: 1, routes: [{ ...extra, name: "user" }] },
      { mode: "merge" },
    ),
  );
  await rejects(api.apply(fixture, { revision: 1 }));
  await rejects(
    api.apply({ version: 1, routes: [extra, { ...user, path: "bad" }] }),
  );
  expect(await read()).toBe(201);
  expect(await api.apply({ version: 1, routes: [extra, user] })).toMatchObject({
    unchanged: 2,
    routes: [{ ruleId: "r2" }, { ruleId: "r1" }],
  });
  expect(await read()).toBe(201);
  await using restored = await stub({ fixture: await api.export() });
  expect((await fetch(restored.url + "/users/1")).status).toBe(200);
  await api.reset({ name: "user", clear: true });
  expect(await api.requests()).toEqual([]);
  expect(await read()).toBe(200);
  await api.remove({ name: "user" });
  expect(await read()).toBe(404);
  expect((await api.apply(fixture)).routes[0]?.ruleId).toBe("r3");
});
testEffect(
  "Effect SDK loads and manages fixtures",
  Layer.empty,
  Effect.gen(function* () {
    const api = yield* Stubd.make({ fixture });
    expect((yield* api.export).routes).toHaveLength(1);
    expect((yield* api.reset()).count).toBe(1);
    yield* api.remove({ ruleId: "r1" });
    expect((yield* api.apply(fixture)).created).toBe(1);
  }),
);
testEffect(
  "in-flight renders stay on their own revision during a reset and replacement",
  TestClock.layer(),
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    const rule = exactRule("POST", Path.make("/"), {
      template: true,
      json: ["{{body.id}}", "{{now}}", "{{uuid}}"],
      next: [{ text: "done" }],
    });
    yield* engine.apply([rule], false);
    const ready = yield* Deferred.make<void>(),
      resume = yield* Deferred.make<void>();
    const read = Effect.gen(function* () {
      yield* Deferred.succeed(ready, undefined);
      yield* Deferred.await(resume);
      return { headers: {}, json: { id: 42 }, bodyKnown: true };
    });
    const resolve = engine
      .resolve({ method: "POST", target: "/" }, read)
      .pipe(Effect.provideService(TemplateUuid, Effect.succeed("fixed")));
    const pending = yield* Effect.forkChild(resolve);
    yield* Deferred.await(ready);
    yield* engine.edit({}, false);
    yield* Deferred.succeed(resume, undefined);
    for (const d of [yield* Fiber.join(pending), yield* resolve]) {
      expect(d._tag === "Respond" && d.response.content).toBe(
        '[42,"1970-01-01T00:00:00.000Z","fixed"]',
      );
    }
  }),
);

test("the example fixtures serve their documented API over HTTP", async () => {
  for (const [file, path, expected] of [
    ["users", "/users/42", { id: "42" }],
    ["payments", "/payments", { amount: 42 }],
    ["pagination", "/items?page=3", { page: "3" }],
    ["inventory", "/stock/abc", { sku: "abc" }],
    ["authentication", "/me", { role: "reader" }],
    ["retry", "/stock", { available: true }],
  ] as const) {
    const data: unknown = await Bun.file(
      "examples/fixtures/" + file + ".stubd.json",
    ).json();
    await using api = await stub({ fixture: Fixture.decode(data) });
    if (file === "retry")
      expect((await fetch(api.url + path)).status).toBe(503);
    const result = await fetch(
      api.url + path,
      file === "payments"
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: '{"amount":42}',
          }
        : { headers: { Authorization: "Bearer synthetic-test-token" } },
    );
    expect(await result.json()).toMatchObject(expected);
  }
});

test("reordering changes tied winners without changing IDs and concurrent writes respect revision", async () => {
  const a = {
    method: "GET",
    path: "/a/:id",
    name: "first",
    response: { text: "first" },
  };
  const b = {
    method: "GET",
    path: "/:id/b",
    name: "second",
    response: { text: "second" },
  };
  await using api = await stub({ fixture: { version: 1, routes: [a, b] } });
  const read = () => fetch(api.url + "/a/b").then((r) => r.text());
  expect(await read()).toBe("second");
  const swapped = await api.apply({ version: 1, routes: [b, a] });
  expect(swapped.routes.map((r) => r.ruleId)).toEqual(["r2", "r1"]);
  expect(await read()).toBe("first");
  const outcomes = await Promise.allSettled(
    [a, b].map((route) =>
      api.apply(
        { version: 1, routes: [route] },
        { revision: swapped.revision },
      ),
    ),
  );
  expect(outcomes.map((r) => r.status).sort()).toEqual([
    "fulfilled",
    "rejected",
  ]);
  const [winner] = (await api.rules()).rules;
  if (!winner) throw Error("No winning rule");
  await api.get(winner.path, { text: "new" });
  expect((await api.export()).routes[0]?.name).toBe(winner.name);
  expect(await read()).toBe("new");
  await api.apply({ version: 1, routes: [] });
  expect((await fetch(api.url + "/a/b")).status).toBe(404);
});
test("typed render failures stay on the winning rule and never fall through", async () => {
  await using api = await stub();
  await api.post("/:any", { text: "fallback" });
  const route = await api.post("/orders", {
    text: "order {{body}}",
    template: true,
  });
  await rejects(
    api.post("/orders", { text: "{{headers.authorization}}", template: true }),
  );
  const res = await fetch(route.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: '{"secret":"private"}',
  });
  expect(res.status).toBe(500);
  expect(await res.text()).toBe("");
  const rows = await api.requests({ explain: true });
  expect(rows[0]).toMatchObject({
    ruleId: route.ruleId,
    matched: true,
    explanations: ["TEMPLATE_TYPE_MISMATCH"],
  });
  expect(JSON.stringify(rows)).not.toContain("private");
});

test("reload preserves the selected template step and records each serving revision", async () => {
  const route = {
    ...user,
    response: {
      text: "first {{params.id}}",
      next: [{ text: "next {{params.id}}" }],
    },
  };
  await using api = await stub({ fixture: { version: 1, routes: [route] } });
  const read = (id: string) =>
    fetch(api.url + "/users/" + id).then((r) => r.text());
  expect(await read("a")).toBe("first a");
  const updated = await api.apply({
    version: 1,
    routes: [{ ...route, priority: 1 }],
  });
  expect(await read("b")).toBe("next b");
  const reset = await api.reset({ name: "user" });
  expect(await read("c")).toBe("first c");
  expect((await api.requests()).map((r) => r.revision)).toEqual([
    1,
    updated.revision,
    reset.revision,
  ]);
});

test("expectation changes survive export without restarting sequences", async () => {
  await using api = await stub({ fixture });
  const read = () => fetch(api.url + "/users/42").then((r) => r.status);
  expect(await read()).toBe(200);
  const changed = {
    version: 1,
    routes: [{ ...user, expect: { times: 2, minIntervalMs: 100 } }],
  };
  expect(await api.apply(changed)).toMatchObject({ updated: 1, revision: 2 });
  expect(await api.apply(changed)).toMatchObject({ unchanged: 1, revision: 2 });
  expect(await read()).toBe(201);
  expect((await api.export()).routes[0]?.expect).toEqual({
    times: 2,
    minIntervalMs: 100,
  });
  await api.get(user.path, { status: 202 });
  expect((await api.export()).routes[0]?.expect).toEqual({
    times: 2,
    minIntervalMs: 100,
  });
  await api.apply(fixture);
  expect((await api.export()).routes[0]?.expect).toBeUndefined();
});

testEffect(
  "run checks the shortest interval per winning route, including the exact boundary",
  TestClock.layer(),
  Effect.gen(function* () {
    const checks = counters(
      Fixture.decode({
        version: 1,
        routes: [
          { ...user, expect: { times: 3, minIntervalMs: 100 } },
          {
            ...user,
            name: "other",
            path: "/other/:id",
            expect: { times: 2, minIntervalMs: 100 },
          },
        ],
      }),
      false,
      yield* Clock.Clock,
    );
    checks.register(0, "r1");
    checks.register(1, "r2");
    const hit = (ruleId: string) =>
      checks.observe({ ruleId, explanations: [] }, 200);
    hit("r1");
    expect(renderReport(checks.report(0))).toContain("fewer than two matches");
    yield* TestClock.adjust(50);
    hit("r2");
    yield* TestClock.adjust(49);
    hit("r1");
    yield* TestClock.adjust(51);
    hit("r2");
    yield* TestClock.adjust(100);
    hit("r1");
    const report = checks.report(0);
    expect(report).toMatchObject({
      exitCode: 2,
      checks: [
        { actual: 3, passed: false, shortestIntervalMs: 99 },
        { actual: 2, passed: true, shortestIntervalMs: 100 },
      ],
    });
    expect(renderReport(report)).toContain(
      "Minimum interval: 100 ms, shortest observed: 99 ms",
    );
    expect(JSON.stringify(report)).not.toContain("previousNanos");
  }),
);
