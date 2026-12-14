import { expect, test } from "bun:test";
import { Effect, Layer, Schema } from "effect";
import fc from "fast-check";
import * as Engine from "../../packages/core/src/Engine";
import { httpAdapter } from "../../packages/runtime/src/HttpAdapter";
import { Transport } from "../../packages/runtime/src/Transport";
import { platform } from "../../packages/platform-bun/src";
import { testEffect } from "./effect";

const get = (path: string, text: string) =>
  Engine.exactGet(Engine.Path.make(path), text);

// A test-only host like a browser interceptor. Returning undefined hands the
// original request back to the host. This test never contacts the upstream.
const intercept = (origin: string, resolve: Engine.Resolve) =>
  Effect.fnUntraced(function* (request: Request) {
    const url = new URL(request.url);
    if (url.origin !== origin) return;
    const decision = yield* resolve({
      method: request.method,
      target: url.pathname + url.search,
    });
    return Engine.Decision.match(decision, {
      Respond: ({ text }) => new Response(text),
      Unmatched: () => undefined,
    });
  });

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
    for (const text of ["declined", ""]) {
      expect(yield* register(get("/invoices/%2F", text))).toBe(
        text ? "unchanged" : "updated",
      );
      const result = yield* handle(request);
      expect(result?.status).toBe(200);
      expect(yield* Effect.promise(() => result!.text())).toBe(text);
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
      const decoded = Schema.decodeUnknownSync(Engine.Rule)(
        JSON.parse(JSON.stringify(Schema.encodeSync(Engine.Rule)(rule))),
      );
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
  const encoded = Schema.encodeSync(Engine.Rule)(rule);
  expect(
    Schema.decodeUnknownSync(Engine.Rule)(JSON.parse(JSON.stringify(encoded))),
  ).toEqual(rule);
  expect(
    Schema.is(Engine.Rule)({
      ...rule,
      match: { ...rule.match, method: "POST" },
    }),
  ).toBeFalse();
  expect(
    Schema.is(Engine.Rule)({ ...rule, behavior: { _tag: "Callback" } }),
  ).toBeFalse();
});
