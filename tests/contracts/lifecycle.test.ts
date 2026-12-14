import { TestClock } from "effect/testing";
import { expect } from "bun:test";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { Path, Port, exactRule } from "../../packages/core/src";
import { Session, Transport } from "../../packages/runtime/src";
import { platform } from "../../packages/platform-bun/src";
import { testEffect } from "./effect";

const rule = {
  port: 0,
  rule: exactRule("GET", Path.make("/"), { text: "ok" }),
} as const;
testEffect(
  "interruption during shutdown cannot leave a closed listener registered",
  platform,
  Effect.gen(function* () {
    const transport = yield* Transport;
    const closing = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const delayed = Layer.succeed(Transport)({
      listen: Effect.fnUntraced(function* (port) {
        const server = yield* transport.listen(port);
        yield* Effect.addFinalizer(() =>
          Effect.andThen(
            Deferred.succeed(closing, undefined),
            Deferred.await(release),
          ),
        );
        return server;
      }),
    });
    yield* Effect.gen(function* () {
      const s = yield* Session;
      const { port } = yield* s.register(rule);
      const stopping = yield* Effect.forkChild(s.stop({ port }));
      yield* Deferred.await(closing);
      const cancellation = yield* Effect.forkChild(Fiber.interrupt(stopping), {
        startImmediately: true,
      });
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(cancellation);
      expect(yield* s.empty).toBeTrue();
      expect((yield* s.register({ ...rule, port })).action).toBe("created");
    }).pipe(Effect.provide(Session.layer.pipe(Layer.provide(delayed))));
  }),
);

testEffect(
  "cancelled acquisition releases its port before retry",
  platform,
  Effect.gen(function* () {
    const transport = yield* Transport;
    const bound = yield* Deferred.make<number>();
    const paused = Layer.succeed(Transport)({
      listen: Effect.fnUntraced(function* (port) {
        const server = yield* transport.listen(port);
        if (server.address._tag !== "UnixPathAddress")
          yield* Deferred.succeed(bound, server.address.port);
        return yield* Effect.never;
      }),
    });
    yield* Effect.gen(function* () {
      const s = yield* Session;
      const start = yield* Effect.forkChild(s.register(rule));
      const port = yield* Deferred.await(bound);
      yield* Fiber.interrupt(start);
      expect(yield* s.empty).toBeTrue();
      yield* transport.listen(Port.make(port));
    }).pipe(Effect.provide(Session.layer.pipe(Layer.provide(paused))));
  }),
);

testEffect(
  "a retiring listener blocks its own port only",
  platform,
  Effect.gen(function* () {
    const transport = yield* Transport;
    const closing = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let first = true;
    const delayed = Layer.succeed(Transport)({
      listen: Effect.fnUntraced(function* (port) {
        const server = yield* transport.listen(port);
        if (first) {
          first = false;
          yield* Effect.addFinalizer(() =>
            Effect.andThen(
              Deferred.succeed(closing, undefined),
              Deferred.await(release),
            ),
          );
        }
        return server;
      }),
    });
    yield* Effect.gen(function* () {
      const s = yield* Session;
      const a = yield* s.register(rule);
      const b = yield* s.register(rule);
      const stop = yield* Effect.forkChild(s.stop(a));
      yield* Deferred.await(closing);
      const retry = yield* Effect.forkChild(
        s.register({ ...rule, port: a.port }),
        {
          startImmediately: true,
        },
      );
      const other = yield* Effect.forkChild(
        s.register({
          port: b.port,
          rule: exactRule("GET", Path.make("/"), { text: "changed" }),
        }),
        { startImmediately: true },
      );
      const independent = yield* Fiber.await(other).pipe(
        Effect.timeoutOption("500 millis"),
        Effect.ensuring(Deferred.succeed(release, undefined)),
      );
      expect(independent._tag).toBe("Some");
      expect((yield* Fiber.join(other)).action).toBe("updated");
      yield* Fiber.join(stop);
      expect((yield* Fiber.join(retry)).action).toBe("created");
    }).pipe(Effect.provide(Session.layer.pipe(Layer.provide(delayed))));
  }),
);

testEffect(
  "expiry retires only the original listener and survives route updates",
  TestClock.layer(),
  Effect.gen(function* () {
    const s = yield* Session;
    const a = yield* s.register({ ...rule, ttlMs: 100 });
    const b = yield* s.register({ ...rule, ttlMs: 100 });
    yield* s.stop(b);
    yield* s.register({ ...rule, port: b.port });
    yield* TestClock.adjust(99);
    yield* s.register({
      port: a.port,
      rule: exactRule("GET", Path.make("/new"), { status: 204 }),
    });
    expect((yield* s.list).ports).toHaveLength(2);
    yield* TestClock.adjust(1);
    expect((yield* s.list).ports).toEqual([b.port]);
    expect((yield* s.stop(a)).action).toBe("absent");
  }).pipe(Effect.provide(Session.layer.pipe(Layer.provide(platform)))),
);
