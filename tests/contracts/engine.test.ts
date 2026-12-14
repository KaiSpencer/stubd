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
        expect(yield* other.resolve(view)).toEqual({
          _tag: "Respond",
          text: "different",
        });
        return other;
      }),
    );
    expect(yield* a.resolve(view)).toEqual({
      _tag: "Respond",
      text: "original",
    });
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
            ).toEqual({ _tag: "Respond", text });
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
      match: { ...rule.match, method: "POST" },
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
  expect(other.behavior.text).toBe("again");
  for (const value of [draft, draft.match, ok, ok.match, ok.behavior])
    expect(Object.isFrozen(value)).toBeTrue();
  const wire = ok.pipe(Rule.encode);
  expect(wire).toEqual({
    match: { _tag: "Exact", method: "GET", path: "/health" },
    behavior: { _tag: "Text", text: "ok" },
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
                    : { _tag: "Respond", text: body },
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
