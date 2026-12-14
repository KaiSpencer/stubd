import { rejects } from "node:assert/strict";
import { expect, test } from "bun:test";
import { Deferred, Fiber, Effect, Layer, Schema } from "effect";
import fc from "fast-check";
import {
  Get,
  exactRule,
  Path,
  target,
  decodeGet,
} from "../../packages/core/src";
import { Session } from "../../packages/runtime/src";
import { platform } from "../../packages/platform-bun/src";
import { stub } from "../../packages/stubd/src";
import { Stubd } from "../../packages/stubd/src/effect";
import { closed } from "./http";

test("target and path round trip", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 65535 }),
      fc.string(),
      (port, text) => {
        const path = "/item-" + encodeURIComponent(text);
        expect(Effect.runSync(target(":" + port + path))).toEqual({
          port,
          path,
        });
        expect(Schema.is(Get)({ port, path, text })).toBeTrue();
      },
    ),
    { numRuns: 250 },
  );
});
test("invalid addresses are rejected before binding", () => {
  for (const raw of [
    "localhost:2222",
    "::1",
    ":65536",
    ":-1",
    ":80/../user",
    ":0/.",
    ":0/%2E%2e/x",
    ":80/a?b",
    ":80/x#y",
    ":80/a b",
  ]) {
    expect(
      Effect.runSync(
        Effect.isFailure(
          Effect.flatMap(target(raw), (t) => decodeGet({ ...t, text: "a" })),
        ),
      ),
      raw,
    ).toBeTrue();
  }
});
test("constructing stop does nothing until executed, two concurrent registrations share ownership", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Session;
        const { port, url } = yield* s.register({
          port: 0,
          rule: exactRule("GET", Path.make("/"), { text: "x" }),
        });
        const stop = s.stop({ port });
        expect(yield* s.empty).toBeFalse();
        expect(
          yield* Effect.promise(() => fetch(url).then((r) => r.text())),
        ).toBe("x");
        yield* stop;
        expect(yield* s.empty).toBeTrue();
        const pair = yield* Effect.all(
          ["/a", "/b"].map((path) =>
            s.register({
              port,
              rule: exactRule("GET", Path.make(path), { text: path }),
            }),
          ),
          { concurrency: "unbounded" },
        );
        for (const r of pair)
          expect(
            yield* Effect.promise(() => fetch(r.url).then((res) => res.text())),
          ).toBe(new URL(r.url).pathname);
      }),
    ).pipe(Effect.provide(Session.layer.pipe(Layer.provide(platform)))),
  );
});
test("Promise SDK, explicit disposal and closed handle", async () => {
  const server = await stub();
  try {
    await server.get("/hello", { text: "hello" });
  } finally {
    await server.close();
  }
  await server.close();
  await closed(server.url);
  await rejects(server.get("/x", { text: "x" }), {
    code: "SERVER_CLOSED",
  });
});
test("Effect SDK contract and cleanup on failure", async () => {
  const result = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const server = yield* Stubd.make();
        yield* server.get("/hello", { text: "hello" });
        return yield* Effect.fail(server.url);
      }),
    ).pipe(Effect.flip),
  );
  expect(typeof result).toBe("string");
  if (typeof result === "string") await closed(result);
});

test("interrupting the owner releases its HTTP listener", async () => {
  const url = await Effect.runPromise(
    Effect.gen(function* () {
      const ready = yield* Deferred.make<string>();
      const fiber = yield* Effect.forkChild(
        Effect.scoped(
          Effect.gen(function* () {
            const server = yield* Stubd.make();
            yield* Deferred.succeed(ready, server.url);
            return yield* Effect.never;
          }),
        ),
      );
      const url = yield* Deferred.await(ready);
      yield* Fiber.interrupt(fiber);
      return url;
    }),
  );
  await closed(url);
});

test("a tagged bind failure can be recovered without losing the original listener", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const first = yield* Stubd.make();
        const recovered = yield* Stubd.make(first.port).pipe(
          Effect.catchTag("PortInUse", () => Stubd.make()),
        );
        expect(recovered.port).not.toBe(first.port);
        expect((yield* first.get("/", { text: "ok" }))._tag).toBe("Registered");
      }),
    ),
  );
});

test("concurrent close and async disposal share completion and reject further edits", async () => {
  const api = await stub();
  const first = api.close();
  const second = api[Symbol.asyncDispose]();
  await rejects(api.get("/", { text: "late" }), {
    _tag: "ServerClosed",
  });
  await Promise.all([first, second]);
  expect(Object.is(first, second)).toBeTrue();
  await closed(api.url);
});
