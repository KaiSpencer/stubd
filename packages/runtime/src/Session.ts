import {
  Context,
  Effect,
  Exit,
  HashMap,
  Layer,
  Option,
  Scope,
  Ref,
  Semaphore,
  RcMap,
} from "effect";
import {
  Disposal,
  type Get,
  type RuleData,
  exactGet,
  type Port,
  type Registration,
  type Stop,
  type StubdError,
} from "@stubd/core";
import { makeServer } from "./Server";
import { Transport } from "./Transport";

interface Entry {
  readonly scope: Scope.Closeable;
  readonly server: Effect.Success<ReturnType<typeof makeServer>>;
}

export class Session extends Context.Service<
  Session,
  {
    readonly get: (input: Get) => Effect.Effect<Registration, StubdError>;
    readonly stop: (input: Stop) => Effect.Effect<Disposal>;
    readonly empty: Effect.Effect<boolean>;
  }
>()("@stubd/runtime/Session") {
  static readonly layer = Layer.effect(
    Session,
    Effect.gen(function* () {
      const parent = yield* Effect.scope;
      const transport = yield* Transport;
      const listeners = yield* Ref.make(HashMap.empty<Port, Entry>());
      // A permit belongs to an operation, a listener to the session. The last
      // waiter releases the per-port semaphore without retaining idle keys.
      const locks = yield* RcMap.make({
        lookup: (_port: Port) => Semaphore.make(1),
      });
      const locked = <A, E>(port: Port, operation: Effect.Effect<A, E>) =>
        Effect.scoped(
          Effect.flatMap(RcMap.get(locks, port), (lock) =>
            lock.withPermit(operation),
          ),
        );

      const open = (port: Get["port"], rule: RuleData) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const scope = yield* Scope.fork(parent);
            return yield* Effect.gen(function* () {
              const server = yield* restore(
                makeServer(port).pipe(
                  Effect.provideService(Transport, transport),
                  Scope.provide(scope),
                ),
              );
              // A port selected by the OS can be reused before a retiring scope
              // has finished. Serialize publication against that port's retirement.
              return yield* Effect.scoped(
                Effect.gen(function* () {
                  if (port === 0) {
                    const lock = yield* RcMap.get(locks, server.port);
                    yield* restore(lock.takeScoped(1));
                  }
                  const result = yield* server.register(rule);
                  yield* Ref.update(
                    listeners,
                    HashMap.set(server.port, { scope, server }),
                  );
                  return result;
                }),
              );
            }).pipe(
              Effect.onError((cause) =>
                Scope.close(scope, Exit.failCause(cause)),
              ),
            );
          }),
        );

      const get = Effect.fn("Session.get")(function* ({
        port,
        path,
        text,
      }: Get) {
        const rule = exactGet(path, text);
        if (port === 0) return yield* open(port, rule);
        return yield* locked(
          port,
          Effect.gen(function* () {
            const entry = HashMap.get(yield* Ref.get(listeners), port);
            if (Option.isSome(entry))
              return yield* entry.value.server.register(rule);
            return yield* open(port, rule);
          }),
        );
      });
      const stop = ({ port }: Stop) =>
        locked(
          port,
          Effect.uninterruptible(
            Effect.gen(function* () {
              const entry = HashMap.get(yield* Ref.get(listeners), port);
              if (Option.isNone(entry))
                return Disposal.make({ port, action: "absent" });
              yield* Scope.close(entry.value.scope, Exit.void).pipe(
                Effect.ensuring(Ref.update(listeners, HashMap.remove(port))),
              );
              return Disposal.make({ port, action: "stopped" });
            }),
          ),
        );
      return Session.of({
        get,
        stop,
        empty: Effect.map(Ref.get(listeners), HashMap.isEmpty),
      });
    }),
  );
}
