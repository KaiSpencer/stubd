import { Deferred, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Path, Port, exactRule } from "../../../packages/core/src";
import { platform } from "../../../packages/platform-bun/src";
import { Session, Transport } from "../../../packages/runtime/src";
import { testEffect } from "../../contracts/effect";
import { trace } from "../spock";

const rule = exactRule("GET", Path.make("/"), { text: "ok" });

for (const [acquisition, ...actions] of [
  ["cancel", "bind_b"],
  ["publish", "stop_a", "bind_b", "stop_a", "deadline"],
  ["publish", "deadline", "bind_b", "stop_a"],
  ["publish", "queue_rebind", "deadline", "stop_a"],
] as const) {
  testEffect(
    [acquisition, ...actions].join(" → "),
    Layer.merge(platform, TestClock.layer()),
    Effect.gen(function* () {
      const transport = yield* Transport;
      const bound = yield* Deferred.make<Port>();
      const publish = yield* Deferred.make<void>();
      const closing = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let held = false;
      const gated = Layer.succeed(Transport)({
        listen: Effect.fnUntraced(function* (port) {
          if (port !== 0) return yield* transport.listen(port);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              held = false;
            }),
          );
          const server = yield* transport.listen(port);
          if (server.address._tag === "UnixPathAddress")
            return yield* Effect.die("Expected TCP");
          held = true;
          yield* Deferred.succeed(bound, Port.make(server.address.port));
          yield* Deferred.await(publish);
          if (actions.some((action) => action === "queue_rebind")) {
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
        const session = yield* Session;
        const run = trace("session");
        const first = yield* Effect.forkChild(
          session.register({ port: 0, rule, ttlMs: 100 }),
        );
        const port = yield* Deferred.await(bound);
        const listed = Effect.map(session.list, (list) =>
          list.ports.includes(port),
        );
        run.observe("init", { bound: held, owner: (yield* listed) ? 1 : 0 });
        let original: string | undefined;
        const startB = () => session.register({ port, rule });
        if (acquisition === "cancel") {
          yield* Fiber.interrupt(first);
          run.observe("cancel", {
            bound: held,
            owner: (yield* listed) ? 1 : 0,
          });
        } else {
          yield* Deferred.succeed(publish, undefined);
          yield* Fiber.join(first);
          original = (yield* session.listener(port)).owner;
          run.observe("publish", { owner: (yield* listed) ? 1 : 0 });
        }
        let replacement: string | undefined;
        for (const action of actions) {
          switch (action) {
            case "queue_rebind": {
              const stop = yield* Effect.forkChild(session.stop({ port }));
              yield* Deferred.await(closing);
              const queued = yield* Effect.forkChild(startB(), {
                startImmediately: true,
              });
              const blocked = queued.pollUnsafe() === undefined;
              yield* Deferred.succeed(release, undefined);
              run.observe("retire", { retiring: blocked });
              const result = yield* Fiber.join(stop);
              run.observe("finalize", {
                bound: held,
                retiring: result.action !== "stopped",
              });
              yield* Fiber.join(queued);
              replacement = (yield* session.listener(port)).owner;
              break;
            }
            case "stop_a":
              if (!original) return yield* Effect.die("Missing original owner");
              yield* session.stop({ port, owner: original });
              break;
            case "deadline":
              yield* TestClock.adjust(100);
              break;
            case "bind_b":
              yield* startB();
              replacement = (yield* session.listener(port)).owner;
              break;
          }
          const current = yield* session.listener(port).pipe(
            Effect.map((server) => server.owner),
            Effect.catchTag("ServerClosed", () => Effect.succeed(undefined)),
          );
          const owner =
            current === undefined
              ? 0
              : current === original
                ? 1
                : current === replacement
                  ? 2
                  : -1;
          run.observe(action === "queue_rebind" ? "bind_b" : action, { owner });
        }
        run.check();
      }).pipe(Effect.provide(Session.layer.pipe(Layer.provide(gated))));
    }),
  );
}
