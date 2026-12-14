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
} from "effect";
import {
  Disposal,
  type Get,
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
      // Only listener lifecycle changes take this lock. HTTP reads stay independent.
      const listeners = yield* Ref.make(HashMap.empty<Port, Entry>());
      const lock = yield* Semaphore.make(1);
      // Waiting for the permit and binding are interruptible. Once acquired,
      // publish the listener or close its scope before delivering cancellation.
      const get = (rule: Get) =>
        lock.withPermit(
          Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              const map = yield* Ref.get(listeners);
              if (rule.port !== 0) {
                const entry = HashMap.get(map, rule.port);
                if (Option.isSome(entry))
                  return yield* entry.value.server.register(
                    rule.path,
                    rule.text,
                  );
              }
              const scope = yield* Scope.fork(parent);
              return yield* Effect.gen(function* () {
                const server = yield* restore(
                  makeServer(rule.port).pipe(
                    Effect.provideService(Transport, transport),
                    Scope.provide(scope),
                  ),
                );
                const result = yield* server.register(rule.path, rule.text);
                yield* Ref.set(
                  listeners,
                  HashMap.set(map, server.port, { scope, server }),
                );
                return result;
              }).pipe(
                Effect.onError((cause) =>
                  Scope.close(scope, Exit.failCause(cause)),
                ),
              );
            }),
          ),
        );
      const stop = ({ port }: Stop) =>
        lock.withPermit(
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
