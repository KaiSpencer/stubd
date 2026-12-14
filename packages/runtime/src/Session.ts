import {
  Context,
  Effect,
  Exit,
  HashMap,
  Layer,
  Option,
  Scope,
  SynchronizedRef,
} from "effect";
import {
  Disposal,
  type Get,
  type Port,
  type Registration,
  type Failure,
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
    readonly get: (input: Get) => Effect.Effect<Registration, Failure>;
    readonly stop: (input: { readonly port: Port }) => Effect.Effect<Disposal>;
    readonly empty: Effect.Effect<boolean>;
  }
>()("@stubd/runtime/Session") {
  static readonly layer = Layer.effect(
    Session,
    Effect.gen(function* () {
      const parent = yield* Effect.scope;
      const transport = yield* Transport;
      // Only listener lifecycle changes take this lock. HTTP reads stay independent.
      const listeners = yield* SynchronizedRef.make(
        HashMap.empty<Port, Entry>(),
      );
      const get = (rule: Get) =>
        SynchronizedRef.modifyEffect(
          listeners,
          Effect.fnUntraced(function* (map) {
            const entry =
              rule.port === 0
                ? Option.none<Entry>()
                : HashMap.get(map, rule.port);
            if (Option.isSome(entry))
              return [
                yield* entry.value.server.register(rule.path, rule.text),
                map,
              ] as const;
            const scope = yield* Scope.fork(parent);
            return yield* Effect.gen(function* () {
              const server = yield* makeServer(rule.port).pipe(
                Effect.provideService(Transport, transport),
                Scope.provide(scope),
              );
              const result = yield* server.register(rule.path, rule.text);
              return [
                result,
                HashMap.set(map, server.port, { scope, server }),
              ] as const;
            }).pipe(Effect.onError(() => Scope.close(scope, Exit.void)));
          }),
        );
      const stop = ({ port }: { readonly port: Port }) =>
        SynchronizedRef.modifyEffect(
          listeners,
          Effect.fnUntraced(function* (map) {
            const entry = HashMap.get(map, port);
            if (Option.isSome(entry))
              yield* Scope.close(entry.value.scope, Exit.void);
            return [
              Disposal.make({
                port,
                action: Option.isSome(entry) ? "stopped" : "absent",
              }),
              HashMap.remove(map, port),
            ] as const;
          }),
        );
      return Session.of({
        get,
        stop,
        empty: Effect.map(SynchronizedRef.get(listeners), HashMap.isEmpty),
      });
    }),
  );
}
