import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { Clock, Effect, Schema, Deferred, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { stub, Fixture } from "stubd";
import { importOpenApi, lintFixture } from "stubd/fixture";
import { counters, jsonSchema, exactRule, Path } from "../../packages/core/src";
import { Ajv2020 } from "ajv/dist/2020.js";
import { testEffect } from "./effect";
import * as Engine from "../../packages/core/src/Engine";
import { webAdapter } from "../../packages/platform-web/src";

const stock = { method: "GET", path: "/stock", response: { status: 200 } };
test("history rules out known mismatches even when other evidence is unavailable", async () => {
  await using api = await stub();
  await fetch(api.url + "/stock?mode=test", {
    headers: { accept: "text/plain" },
  });
  const query = { mode: "test" };
  await api.verify({
    times: 0,
    query,
    headers: { accept: "application/json" },
  });
  await rejects(
    api.verify({ times: 0, query, headers: { accept: "text/plain" } }),
    { _tag: "HistoryIncomplete" },
  );
});
test("states are local, affect precedence, round trip and reset with sequences", async () => {
  const fixture = {
    version: 1,
    routes: [
      {
        ...stock,
        name: "create",
        method: "POST",
        response: { status: 201, setState: "created" },
      },
      { ...stock, response: { status: 404 } },
      {
        ...stock,
        match: { state: "created" },
        response: { json: { available: true } },
        expect: { times: 1, after: "create" },
      },
    ],
  };
  await using api = await stub({ fixture });
  await using other = await stub({ fixture });
  const url = api.url + "/stock";
  expect((await fetch(url)).status).toBe(404);
  expect((await fetch(url, { method: "POST" })).status).toBe(201);
  expect(await (await fetch(url)).json()).toEqual({ available: true });
  expect((await fetch(other.url + "/stock")).status).toBe(404);
  expect((await api.check(true)).exitCode).toBe(0);
  expect((await api.export()).routes[2]?.match?.state).toBe("created");
  await api.reset({ clear: true });
  expect((await fetch(url)).status).toBe(404);
  expect((await api.check()).exitCode).toBe(2);
});
test("real socket faults and partial streams consume exactly one sequence step", async () => {
  await using api = await stub();
  const { url } = await api.get("/events", {
    fault: "reset",
    next: [
      { fault: "drop" },
      { stream: { chunks: ["one"], intervalMs: 30, interrupt: true } },
      { stream: { chunks: ["a\nb", "end"], sse: true, intervalMs: 5 } },
    ],
  });
  const get = () =>
    fetch(url, { signal: AbortSignal.timeout(2000), keepalive: false });
  for (let i = 0; i < 2; i++)
    await rejects(
      get(),
      (e) => e instanceof Error && e.name !== "TimeoutError",
    );
  const reader = (await get()).body?.getReader();
  if (!reader) throw new Error("Missing partial response");
  const first = await reader.read();
  if (first.done) throw new Error("Empty stream");
  expect(first.value).toEqual(new TextEncoder().encode("one"));
  await rejects(reader.read());
  const response = await get();
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  expect(await response.text()).toBe("data: a\ndata: b\n\ndata: end\n\n");
  expect((await api.requests()).map((r) => r.status)).toEqual([0, 0, 200, 200]);
});
testEffect(
  "retry checks exclude server latency, reject overlaps, enforce order and repeat the last backoff",
  TestClock.layer(),
  Effect.gen(function* () {
    const fixture = Fixture.decode({
      version: 1,
      routes: [
        { ...stock, name: "login", path: "/login" },
        {
          ...stock,
          expect: { maxRetries: 3, backoffMs: [100, 200], after: "login" },
        },
      ],
    });
    const clock = yield* Clock.Clock;
    function start() {
      const checks = counters(fixture, true, clock);
      checks.register(0, "r1");
      checks.register(1, "r2");
      return {
        hit: (ruleId = "r2") =>
          checks.observe({ ruleId, explanations: [] }, 200).ready,
        result: () => checks.report(0).checks[0],
      };
    }
    const a = start();
    const ready = a.hit();
    yield* TestClock.adjust(1050);
    ready?.();
    yield* TestClock.adjust(1);
    a.hit("r1");
    a.hit();
    expect(a.result()).toMatchObject({
      passed: false,
      failedRetry: 1,
      requiredWaitMs: 100,
      observedWaitMs: 1,
      outOfOrder: true,
    });
    const b = start();
    b.hit("r1");
    b.hit()?.();
    for (const ms of [100, 200, 200]) {
      yield* TestClock.adjust(ms);
      b.hit()?.();
      expect(b.result()).toMatchObject({ passed: true });
    }
    yield* TestClock.adjust(200);
    b.hit();
    expect(b.result()).toMatchObject({ passed: false, actual: 5 });
    const overlap = start();
    overlap.hit("r1");
    overlap.hit();
    overlap.hit();
    expect(overlap.result()).toMatchObject({ passed: false, failedRetry: 1 });
  }),
);
test("fixture schema and decoder agree on delivery modes and retry bounds", () => {
  const validate = new Ajv2020({ strict: false }).compile(jsonSchema());
  for (const [patch, ok] of [
    [{ response: { fault: "reset" } }, true],
    [{ response: { stream: { chunks: ["hi"] } } }, true],
    [{ response: { fault: "drop", text: "x" } }, false],
    [{ method: "HEAD", response: { stream: { chunks: ["x"] } } }, false],
    [{ response: { status: 204, stream: { chunks: ["x"] } } }, false],
    [{ response: { stream: { chunks: [] } } }, false],
    [{ expect: { maxRetries: 0 } }, true],
    [{ expect: { times: 2, sameHeaders: ["X-Key"], sameJson: true } }, true],
    [{ expect: { times: 2, sameHeaders: [] } }, false],
    [{ expect: { times: 2, sameHeaders: ["x", "bad name"] } }, false],
    [{ expect: { times: 1, sameHeaders: ["x"] } }, false],
    [{ expect: { maxRetries: 0, sameJson: true } }, false],
    [{ expect: { times: 1, sameJson: false } }, true],
    [{ expect: { times: 1, maxRetries: 0 } }, false],
    [{ expect: { times: 2, backoffMs: [0] } }, false],
  ] as const) {
    const input = { version: 1, routes: [{ ...stock, ...patch }] };
    expect(validate(input)).toBe(ok);
    if (ok) Fixture.decode(input);
    else expect(() => Fixture.decode(input)).toThrow();
  }
});
test("lint detects shadowed paths, unreachable states and impossible order", () => {
  const fixture = Fixture.decode({
    version: 1,
    routes: [
      {
        ...stock,
        path: "/:id",
        priority: 10,
        name: "first",
        expect: { times: 1, after: "last" },
      },
      { ...stock, name: "last", expect: { times: 1, after: "first" } },
      { ...stock, method: "POST", match: { state: "missing" } },
    ],
  });
  expect(lintFixture(fixture).issues.map((i) => i.code)).toEqual([
    "SHADOWED",
    "IMPOSSIBLE_ORDER",
    "IMPOSSIBLE_ORDER",
    "UNREACHABLE_STATE",
  ]);
});
test("import local OpenAPI references as literal examples", async () => {
  const doc = {
    openapi: "3.1.0",
    paths: {
      "/orders/{id}": {
        get: { responses: { 200: { $ref: "#/components/responses/order" } } },
      },
    },
    components: {
      responses: {
        order: {
          content: { "application/json": { example: { id: "{{literal}}" } } },
        },
      },
    },
  };
  const fixture = await Effect.runPromise(importOpenApi(doc));
  expect(fixture.routes[0]).toMatchObject({
    path: "/orders/:id",
    template: false,
    response: { json: { id: "{{literal}}" } },
  });
  expect(Schema.is(Schema.Json)(fixture)).toBeTrue();
});

testEffect(
  "a transition during upload rechecks pinned candidates without repeating the read",
  Layer.empty,
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    const path = Path.make("/upload");
    yield* engine.save(
      exactRule("POST", path, { status: 201 }, { json: { id: 1 } }),
    );
    yield* engine.save(
      exactRule(
        "POST",
        path,
        { status: 409 },
        { priority: 10, state: "closed" },
      ),
    );
    yield* engine.save(
      exactRule("POST", Path.make("/close"), {
        status: 204,
        setState: "closed",
      }),
    );
    const reading = yield* Deferred.make<void>();
    const resume = yield* Deferred.make<void>();
    let reads = 0;
    const trace: Engine.Trace = { explanations: [], rejected: [] };
    const upload = yield* Effect.forkChild(
      engine.resolve(
        {
          method: "POST",
          target: path,
          headers: { "content-type": "application/json" },
        },
        Effect.gen(function* () {
          reads++;
          yield* Deferred.succeed(reading, undefined);
          yield* Deferred.await(resume);
          return { headers: {}, bodyKnown: true, json: { id: 1 } };
        }),
        trace,
      ),
    );
    yield* Deferred.await(reading);
    yield* engine.resolve({ method: "POST", target: "/close" });
    yield* Deferred.succeed(resume, undefined);
    expect(yield* Fiber.join(upload)).toMatchObject({
      response: { status: 409 },
    });
    expect(reads).toBe(1);
    expect(trace.explanations).toEqual([]);
  }),
);
testEffect(
  "Fetch interceptors keep faults distinct from misses and frame SSE",
  Layer.empty,
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    yield* engine.save(
      exactRule("GET", Path.make("/"), {
        fault: "drop",
        next: [{ stream: { sse: true, chunks: ["hello"] } }],
      }),
    );
    const handle = webAdapter("https://example.test", engine.resolve);
    const send = () => handle(new Request("https://example.test/"));
    expect((yield* send())?.type).toBe("error");
    const stream = yield* send();
    if (!stream) return yield* Effect.die("Expected a stream");
    expect(yield* Effect.promise(() => stream.text())).toBe("data: hello\n\n");
  }),
);

test("retry checks compare live requests and clear their baseline with the check window", async () => {
  await using api = await stub({
    fixture: {
      version: 1,
      routes: [
        {
          method: "POST",
          path: "/payments",
          response: { status: 201 },
          expect: {
            maxRetries: 3,
            sameHeaders: ["Idempotency-Key", "X-User"],
            sameJson: true,
          },
        },
      ],
    },
  });
  const send = async (body: string, key?: string) => {
    const response = await fetch(api.url + "/payments", {
      method: "POST",
      headers: {
        "content-type": "application/problem+json",
        "x-user": "alice",
        ...(key ? { "idempotency-key": key } : {}),
      },
      body,
    });
    expect(response.status).toBe(201);
  };
  const original = '{"secret":[1,2],"a":null}';
  await send(original, "private-key");
  await send('{"a":null,"secret":[1,2]}', "private-key");
  expect((await api.check()).exitCode).toBe(0);
  await send('{"secret":[2,1],"a":null}', "private-key");
  await send(original, "private-key");
  const report = await api.check();
  expect(report).toMatchObject({
    exitCode: 2,
    checks: [
      { actual: 4, consistencyFailure: { attempt: 3, reason: "Changed JSON" } },
    ],
  });
  expect(JSON.stringify(report)).not.toMatch(/secret|private-key/);
  await api.clear();
  await send("null", "new-key");
  await send("null", "new-key");
  expect((await api.check()).exitCode).toBe(0);
  await send("null");
  expect((await api.check()).checks[0]).toMatchObject({
    consistencyFailure: {
      attempt: 3,
      reason: "Missing header",
      header: "Idempotency-Key",
    },
  });
  await api.clear();
  await send("invalid", "new-key");
  expect((await api.check()).checks[0]).toMatchObject({
    passed: false,
    consistencyFailure: { attempt: 1, reason: "Invalid or unavailable JSON" },
  });
});

testEffect(
  "JSON comparisons preserve decision order when uploads finish in reverse",
  TestClock.layer(),
  Effect.gen(function* () {
    const checks = counters(
      Fixture.decode({
        version: 1,
        routes: [
          {
            ...stock,
            method: "POST",
            expect: { times: 2, sameJson: true },
          },
        ],
      }),
      false,
      yield* Clock.Clock,
    );
    checks.register(0, "r1");
    const hit = () =>
      checks.observe({ ruleId: "r1", explanations: [] }, 200).inspect;
    const first = hit();
    const second = hit();
    second?.({ headers: {}, bodyKnown: true, json: 2 });
    expect(checks.report(0).checks[0]).toMatchObject({
      passed: false,
      pendingJson: 1,
      actual: 2,
    });
    first?.({ headers: {}, bodyKnown: true, json: 1 });
    expect(checks.report(0).checks[0]).toMatchObject({
      passed: false,
      consistencyFailure: { attempt: 2, reason: "Changed JSON" },
    });
  }),
);
