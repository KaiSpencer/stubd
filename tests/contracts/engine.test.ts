import { TestClock } from "effect/testing";
import { exactRule } from "../../packages/core/src";
import { Fiber } from "effect";
import { rejects } from "node:assert/strict";
import { webAdapter as intercept } from "../../packages/platform-web/src";
import { expect, test } from "bun:test";
import { Effect, Equal, Layer, Schema } from "effect";
import fc from "fast-check";
import { stub, Http, Rule, Response as Reply } from "../../packages/stubd/src";
import * as Engine from "../../packages/core/src/Engine";
import { httpAdapter } from "../../packages/runtime/src/HttpAdapter";
import { Transport } from "../../packages/runtime/src/Transport";
import { platform } from "../../packages/platform-bun/src";
import { testEffect } from "./effect";

const textResponse = (body: string) =>
  ({
    _tag: "Respond",
    response: Reply.text(body),
  }) as const;
const get = (path: string, text: string) =>
  Http.get(path).pipe(Rule.respond(Reply.text(text)));

testEffect(
  "one live ruleset serves HTTP and an origin-scoped interceptor with different miss policies",
  platform,
  Effect.gen(function* () {
    const { register, resolve } = yield* Engine.make;
    const origin = "https://billing.example";
    const handle = intercept(origin, resolve);
    const transport = yield* Transport;
    const server = yield* transport.listen(0);
    if (server.address._tag === "UnixPathAddress")
      return yield* Effect.die("Expected TCP");
    const local = "http://127.0.0.1:" + server.address.port;
    yield* server.serve(httpAdapter(resolve));

    const path = "/invoices/%2F?expand=customer";
    const request = new Request(origin + path);
    expect(yield* handle(request)).toBeUndefined();
    expect(yield* register(get("/invoices/%2F", "declined"))).toBe("created");
    for (const [method, target, status] of [
      ["GET", path, 200],
      ["POST", path, 404],
      ["GET", "/invoices/%2F/", 404],
    ] as const) {
      const response = yield* Effect.promise(() =>
        fetch(local + target, { method }),
      );
      expect(response.status).toBe(status);
      const body = yield* Effect.promise(() => response.text());
      if (status === 200) expect(body).toBe("declined");
    }
    for (const text of ["declined", ""]) {
      expect(yield* register(get("/invoices/%2F", text))).toBe(
        text ? "unchanged" : "updated",
      );
      const result = yield* handle(request);
      expect(result).toBeInstanceOf(Response);
      expect(result?.status).toBe(200);
      const again = yield* handle(request);
      expect(again).not.toBe(result);
      if (!again || !result) throw new Error("Expected two matched responses");
      expect(yield* Effect.promise(() => again.text())).toBe(text);
      expect(result?.bodyUsed).toBeFalse();
      expect(yield* Effect.promise(() => result.text())).toBe(text);
      expect(
        yield* Effect.promise(() => fetch(local + path).then((r) => r.text())),
      ).toBe(text);
    }
    expect(
      yield* handle(new Request("https://other.example" + path)),
    ).toBeUndefined();
    const post = new Request(origin + path, {
      method: "POST",
      body: "unchanged",
    });
    expect(yield* handle(post)).toBeUndefined();
    expect(post.bodyUsed).toBeFalse();
    expect(
      yield* handle(new Request(origin + "/invoices/other")),
    ).toBeUndefined();
    const status = yield* Effect.promise(() =>
      fetch(local + "/invoices/other").then((r) => r.status),
    );
    expect(status).toBe(404);
  }),
);

testEffect(
  "no listener is needed and closing a binding cannot turn into a passthrough",
  Layer.empty,
  Effect.gen(function* () {
    const a = yield* Engine.make;
    const rule = get("/same", "original");
    yield* a.register(rule);
    const view = { method: "GET", target: "/same" };
    const b = yield* Effect.scoped(
      Effect.gen(function* () {
        const other = yield* Engine.make;
        expect((yield* other.resolve(view))._tag).toBe("Unmatched");
        yield* other.register(get("/same", "different"));
        expect(yield* other.resolve(view)).toEqual(textResponse("different"));
        return other;
      }),
    );
    expect(yield* a.resolve(view)).toEqual(textResponse("original"));
    expect((yield* Effect.flip(b.register(rule)))._tag).toBe("EngineClosed");
    const handle = intercept("https://example.org", b.resolve);
    expect(
      (yield* Effect.flip(handle(new Request("https://example.org/same"))))
        ._tag,
    ).toBe("EngineClosed");
  }),
);

test("serializable rules preserve idempotence and exact response text without a server", () => {
  fc.assert(
    fc.property(fc.string(), (text) => {
      const rule = get("/hello", text);
      const decoded = Rule.decode(
        JSON.parse(JSON.stringify(Rule.encode(rule))),
      );
      expect(Equal.equals(decoded, rule)).toBeTrue();
      Effect.runSync(
        Effect.scoped(
          Effect.gen(function* () {
            const engine = yield* Engine.make;
            expect(yield* engine.register(decoded)).toBe("created");
            expect(yield* engine.register(rule)).toBe("unchanged");
            expect(
              yield* engine.resolve({ method: "GET", target: "/hello?x=1" }),
            ).toEqual(textResponse(text));
          }),
        ),
      );
    }),
    { numRuns: 250 },
  );
});

testEffect(
  "concurrent identical registrations produce a single creation",
  Layer.empty,
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    const actions = yield* Effect.all(
      Array.from({ length: 32 }, () => engine.register(get("/same", "ok"))),
      { concurrency: "unbounded" },
    );
    expect(actions.filter((action) => action === "created")).toHaveLength(1);
    expect(actions.filter((action) => action === "unchanged")).toHaveLength(31);
  }),
);

testEffect(
  "an expired resolver returns service unavailable on a still-live listener",
  platform,
  Effect.gen(function* () {
    const expired = yield* Effect.scoped(Engine.make);
    const transport = yield* Transport;
    const server = yield* transport.listen(0);
    if (server.address._tag === "UnixPathAddress")
      return yield* Effect.die("Expected TCP");
    const url = "http://127.0.0.1:" + server.address.port;
    yield* server.serve(httpAdapter(expired.resolve));
    const response = yield* Effect.promise(() => fetch(url));
    expect(response.status).toBe(503);
    expect(yield* Effect.promise(() => response.text())).toBe("");
  }),
);

test("the portable rule round-trips with only the supported matcher and behavior", () => {
  const rule = get("/health", "ok");
  const encoded = Schema.encodeSync(Engine.RuleData)(rule);
  expect(
    Schema.decodeUnknownSync(Engine.RuleData)(
      JSON.parse(JSON.stringify(encoded)),
    ),
  ).toEqual(rule);
  expect(
    Schema.is(Engine.RuleData)({
      ...rule,
      match: { ...rule.match, method: "TRACE" },
    }),
  ).toBeFalse();
  expect(
    Schema.is(Engine.RuleData)({ ...rule, behavior: { _tag: "Callback" } }),
  ).toBeFalse();
});

test("reusing a draft produces independent, immutable rules and plain JSON", () => {
  const draft = Http.get("/health");
  const ok = draft.pipe(Rule.respond(Reply.text("ok")));
  const other = Rule.respond(draft, Reply.text("again"));
  expect(draft).not.toHaveProperty("behavior");
  expect(other.behavior.response.content).toBe("again");
  for (const value of [draft, draft.match, ok, ok.match, ok.behavior])
    expect(Object.isFrozen(value)).toBeTrue();
  const wire = ok.pipe(Rule.encode);
  expect(wire).toEqual({
    match: { _tag: "Exact", method: "GET", path: "/health" },
    behavior: {
      _tag: "Static",
      response: {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
        body: { _tag: "Text", text: "ok" },
      },
    },
  });
  expect(Object.getPrototypeOf(wire)).toBe(Object.prototype);
  expect(wire).not.toHaveProperty("pipe");
  for (const restored of [
    new Rule.Rule(ok),
    Rule.Rule.make(ok),
    Rule.decode(wire),
    Schema.decodeUnknownSync(Rule.Rule)(wire),
  ]) {
    expect(restored.pipe(Rule.encode)).toEqual(wire);
    for (const value of [restored, restored.match, restored.behavior])
      expect(Object.isFrozen(value)).toBeTrue();
  }
  expect(() =>
    Rule.decode({ ...wire, behavior: { ...wire.behavior, callback: true } }),
  ).toThrow();
  expect(() => Rule.decode(draft)).toThrow();
  expect(() => Http.get("/a/..")).toThrow();
});

test("use and get share registration identity and invalid input cannot replace a rule", async () => {
  await using api = await stub();
  const rule = get("/health", "ok");
  const registration = await api.use(rule);
  expect(registration.action).toBe("created");
  expect((await api.get("/health", { text: "ok" })).action).toBe("unchanged");
  // @ts-expect-error JavaScript callers may submit incomplete rules.
  await rejects(api.use(Http.get("/health")), {
    _tag: "InvalidTarget",
  });
  expect(await (await fetch(registration.url)).text()).toBe("ok");
  expect((await api.use(get("/health", "changed"))).action).toBe("updated");
  expect(await (await fetch(registration.url)).text()).toBe("changed");
  await api.close();
  await rejects(api.use(rule), { _tag: "ServerClosed" });
});

// Compare many short histories to a plain map without multiplying process tests.
test("registration histories preserve independent paths and the latest response", () => {
  const paths = ["/a", "/a/", "/b"] as const;
  const edit = fc.record({
    path: fc.constantFrom(...paths),
    text: fc.constantFrom("", "one", "two"),
  });
  fc.assert(
    fc.property(fc.array(edit, { minLength: 1, maxLength: 20 }), (edits) => {
      Effect.runSync(
        Effect.scoped(
          Effect.gen(function* () {
            const engine = yield* Engine.make;
            const model = new Map<string, string>();
            for (const { path, text } of edits) {
              const previous = model.get(path);
              const expected =
                previous === undefined
                  ? "created"
                  : previous === text
                    ? "unchanged"
                    : "updated";
              expect(yield* engine.register(get(path, text))).toBe(expected);
              model.set(path, text);
              for (const target of paths) {
                const reply = yield* engine.resolve({ method: "GET", target });
                const body = model.get(target);
                expect(reply).toEqual(
                  body === undefined
                    ? { _tag: "Unmatched" }
                    : textResponse(body),
                );
              }
            }
          }),
        ),
      );
    }),
    { numRuns: 100 },
  );
});

testEffect(
  "portable JSON rules snapshot inputs and preserve Fetch request bodies",
  Layer.empty,
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    const origin = "https://example.org";
    const handle = intercept(origin, engine.resolve);
    const data = { ids: [1, 2] };
    const base = Reply.json(data);
    const response = base.pipe(
      Reply.status(201),
      Reply.header("X-Result", "first"),
      Reply.header("x-result", "last"),
    );
    const rule = Http.post("/items").pipe(Rule.respond(response));
    data.ids.push(3);
    expect(base.status).toBe(200);
    expect(Object.isFrozen(rule.behavior.response.headers)).toBeTrue();
    const saved = Rule.encode(rule);
    const restored = Rule.decode(JSON.parse(JSON.stringify(saved)));
    expect(yield* engine.register(restored)).toBe("created");
    expect(yield* engine.register(rule)).toBe("unchanged");
    const request = new Request(origin + "/items", {
      method: "POST",
      body: "untouched",
    });
    const result = yield* handle(request);
    expect(request.bodyUsed).toBeFalse();
    if (!result) throw new Error("Expected a matched response");
    expect(result.status).toBe(201);
    expect(result?.headers.get("x-result")).toBe("last");
    expect(result?.headers.get("content-type")).toBe("application/json");
    expect(yield* Effect.promise(() => result.json())).toEqual({
      ids: [1, 2],
    });
    for (const status of [204, 205, 304]) {
      yield* engine.register(
        Rule.respond(Http.post("/items"), Reply.empty(status)),
      );
      const empty = yield* handle(request);
      expect(empty?.body).toBeNull();
      expect(empty?.status).toBe(status);
      expect(() =>
        Rule.decode({
          ...saved,
          behavior: {
            ...saved.behavior,
            response: { ...saved.behavior.response, status },
          },
        }),
      ).toThrow();
    }
    expect(() =>
      Rule.decode({ ...saved, match: { ...saved.match, method: "HEAD" } }),
    ).toThrow();
    expect(() => Rule.respond(Http.head("/"), base)).toThrow();
    expect(() => Reply.status(base, 204)).toThrow();
    expect(() => Reply.header(base, "X-Bad", "bad\r\n")).toThrow();
  }),
);

test("invalid registrations cannot mutate a live response", async () => {
  await using api = await stub();
  const { url } = await api.post("/", {
    json: false,
    headers: { "X-Mode": "a" },
  });
  expect(
    (
      await api.post("/", {
        status: 200,
        json: false,
        headers: { "x-mode": "a" },
      })
    ).action,
  ).toBe("unchanged");
  expect(
    (await api.post("/", { json: false, headers: { "x-mode": "b" } })).action,
  ).toBe("updated");
  for (const response of [
    {},
    { json: null, text: "" },
    { json: NaN },
    { json: Infinity },
    { status: 199 },
    { status: 600 },
    { status: 200.1 },
    { status: 204, text: "" },
    { status: 205, json: null },
    { status: 304, text: "no" },
    ...["Content-Length", "Transfer-Encoding", "Connection", "bad name"].map(
      (name) => ({ text: "bad", headers: { [name]: "1" } }),
    ),
    { text: "bad", headers: { X: "one", x: "two" } },
    { text: "bad", headers: { x: "one\r\ntwo" } },
  ]) {
    // @ts-expect-error include conflicting and missing body options from untyped callers
    await rejects(api.post("/", response), {
      _tag: "InvalidTarget",
    });
  }
  await rejects(api.head("/", { text: "no" }), {
    _tag: "InvalidTarget",
  });
  const result = await fetch(url, { method: "POST" });
  expect(result.headers.get("x-mode")).toBe("b");
  expect(await result.json()).toBeFalse();
});

test("HttpResponse normalizes and freezes every construction path while retaining the Static wire tag", () => {
  const input = {
    status: 201,
    body: { _tag: "Json", value: { items: [1] } },
    headers: { "X-Id": "  one " },
  } as const;
  expect(Reply.Description).toBe(Engine.HttpResponse);
  for (const response of [
    new Engine.HttpResponse(input),
    Engine.HttpResponse.make(input),
    Schema.decodeUnknownSync(Engine.HttpResponse)(input),
  ]) {
    expect(response.content).toBe('{"items":[1]}');
    expect(response.headers["x-id"]).toBe("one");
    for (const part of [response, response.headers, response.body])
      expect(Object.isFrozen(part)).toBeTrue();
    const wire = Rule.encode(Rule.respond(Http.post("/items"), response));
    expect(wire.behavior._tag).toBe("Static");
    expect(Rule.decode(wire).behavior.response).toEqual(response);
  }
});

test("behavior and decision decoders retain the complete response constraints", () => {
  const response = {
    status: 204,
    headers: {},
    body: { _tag: "Text", text: "invalid" },
  };
  expect(() =>
    Schema.decodeUnknownSync(Engine.HttpResponse)(response),
  ).toThrow();
  expect(() =>
    Schema.decodeUnknownSync(Engine.Behavior)({ _tag: "Static", response }),
  ).toThrow();
  expect(() =>
    Schema.decodeUnknownSync(Engine.Decision)({ _tag: "Respond", response }),
  ).toThrow();
});

test("wire input is normalized, privately snapshotted and idempotent with authoring helpers", async () => {
  await using api = await stub();
  const json = { nested: [true, null, 1, "value"] };
  const source = Http.put("/record").pipe(Rule.respond(Reply.json(json)));
  const wire = Rule.encode(source);
  const data = {
    ...wire,
    behavior: {
      ...wire.behavior,
      response: {
        ...wire.behavior.response,
        headers: { "Content-Type": " application/json  ", "X-Test": "  ok " },
      },
    },
  };
  const rule = Rule.decode(data);
  expect(rule.behavior.response.headers).toEqual({
    "content-type": "application/json",
    "x-test": "ok",
  });
  const saved = rule.behavior.response.body;
  expect(saved).toEqual({ _tag: "Json", value: json });
  expect(Object.isFrozen(saved)).toBeTrue();
  json.nested.push(2);
  const route = await api.use(rule);
  expect(
    (
      await api.put("/record", {
        json: { nested: [true, null, 1, "value"] },
        headers: { "x-test": "ok" },
      })
    ).action,
  ).toBe("unchanged");
  expect(
    await (await fetch(route.url, { method: "PUT", body: "ignored" })).json(),
  ).toEqual({ nested: [true, null, 1, "value"] });
  for (const headers of [
    { "Content-Encoding": "gzip" },
    { "Content-Type": "   " },
  ]) {
    expect(() =>
      Rule.decode({
        ...data,
        behavior: {
          ...data.behavior,
          response: { ...data.behavior.response, headers },
        },
      }),
    ).toThrow();
  }
});

testEffect(
  "HTTP and Fetch produce the same responses for structured and empty bodies",
  platform,
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    const server = yield* (yield* Transport).listen(0);
    if (server.address._tag === "UnixPathAddress")
      return yield* Effect.die("Expected TCP");
    const origin = "http://127.0.0.1:" + server.address.port;
    const handle = intercept(origin, engine.resolve);
    yield* server.serve(httpAdapter(engine.resolve));
    for (const response of [
      Reply.json(false),
      Reply.json([1, null]),
      Reply.json("abc"),
      Reply.json(3),
      Reply.empty(204),
      Reply.empty(205),
      Reply.empty(304),
      Reply.text("hello").pipe(Reply.header("Content-Type", "text/custom")),
    ]) {
      yield* engine.register(Rule.respond(Http.post("/"), response));
      const request = new Request(origin, { method: "POST", body: "incoming" });
      const intercepted = yield* handle(request);
      if (!intercepted) throw new Error("Expected a matched Fetch response");
      expect(request.bodyUsed).toBeFalse();
      const actual = yield* Effect.promise(() => fetch(request));
      expect(actual.status).toBe(intercepted.status);
      expect(actual.headers.get("content-type")).toBe(
        intercepted.headers.get("content-type"),
      );
      expect(yield* Effect.promise(() => actual.text())).toBe(
        yield* Effect.promise(() => intercepted.text()),
      );
    }
  }),
);

testEffect(
  "a delayed response reserves its step before a concurrent match and can be interrupted",
  TestClock.layer(),
  Effect.gen(function* () {
    const engine = yield* Engine.make;
    const rule = exactRule("GET", Engine.Path.make("/"), {
      status: 503,
      delayMs: 50,
      next: [{ status: 204, delayMs: 10 }],
    });
    yield* engine.register(Rule.decode(Rule.encode(rule)));
    const handle = intercept("https://api.example", engine.resolve);
    const request = new Request("https://api.example/");
    const first = yield* Effect.forkChild(handle(request), {
      startImmediately: true,
    });
    expect((yield* engine.rules)[0]?.status).toBe(204);
    const second = yield* Effect.forkChild(handle(request), {
      startImmediately: true,
    });
    yield* TestClock.adjust(9);
    expect(second.pollUnsafe()).toBeUndefined();
    yield* TestClock.adjust(1);
    expect((yield* Fiber.join(second))?.status).toBe(204);
    expect(first.pollUnsafe()).toBeUndefined();
    yield* Fiber.interrupt(first);
    expect((yield* engine.rules)[0]?.status).toBe(204);
  }),
);
