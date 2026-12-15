import {
  Context,
  Effect,
  Exit,
  Fiber,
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
  Listeners,
  ServerClosed,
  type Register,
  type Start,
  Started,
  PortInUse,
  type Port,
  type Registration,
  type Stop,
  type StubdError,
} from "@stubd/core";
import { makeServer } from "./Server";
import { Transport } from "./Transport";

interface Entry {
  readonly expiry: Fiber.Fiber<void> | undefined;
  readonly scope: Scope.Closeable;
  readonly server: Effect.Success<ReturnType<typeof makeServer>>;
}

export class Session extends Context.Service<
  Session,
  {
    readonly start: (input: Start) => Effect.Effect<Started, StubdError>;
    readonly register: (
      input: Register,
    ) => Effect.Effect<Registration, StubdError>;
    readonly stop: (input: Stop) => Effect.Effect<Disposal>;
    readonly list: Effect.Effect<typeof Listeners.Type>;
    readonly listener: (
      port: Port,
    ) => Effect.Effect<Entry["server"], ServerClosed>;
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

      const open = <A>(
        port: Register["port"],
        init: (server: Entry["server"]) => Effect.Effect<A, StubdError>,
        ttlMs?: number,
        fixture?: Start["fixture"],
      ) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const scope = yield* Scope.fork(parent);
            return yield* Effect.gen(function* () {
              const server = yield* restore(
                makeServer(port, fixture).pipe(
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
                  const result = yield* init(server);
                  // The timer belongs to the session so it can close the listener scope.
                  const expiry =
                    ttlMs === undefined
                      ? undefined
                      : yield* Effect.forkIn(
                          Effect.sleep(ttlMs).pipe(
                            Effect.andThen(retire(server.port, scope)),
                            Effect.asVoid,
                          ),
                          parent,
                          { startImmediately: true, uninterruptible: false },
                        );
                  yield* Ref.update(
                    listeners,
                    HashMap.set(server.port, { scope, server, expiry }),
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

      const register = Effect.fn("Session.register")(function* ({
        port,
        rule,
        ttlMs,
      }: Register) {
        if (port === 0)
          return yield* open(port, (s) => s.register(rule), ttlMs);
        return yield* locked(
          port,
          Effect.gen(function* () {
            const entry = HashMap.get(yield* Ref.get(listeners), port);
            if (Option.isSome(entry))
              return yield* entry.value.server.register(rule);
            return yield* open(port, (s) => s.register(rule));
          }),
        );
      });
      const start = Effect.fn("Session.start")(function* ({
        port,
        fixture,
        ttlMs,
      }: Start) {
        const launch = open(
          port,
          (server) =>
            Effect.gen(function* () {
              if (!server.initialResult)
                return yield* Effect.die("Missing initial fixture");
              return Started.make({
                port: server.port,
                url: server.url,
                owner: server.owner,
                revision: server.initialResult.revision,
                routes: server.initialResult.routes,
              });
            }),
          ttlMs,
          fixture,
        );
        if (port === 0) return yield* launch;
        return yield* locked(
          port,
          Effect.gen(function* () {
            if (HashMap.has(yield* Ref.get(listeners), port))
              return yield* new PortInUse({ port });
            return yield* launch;
          }),
        );
      });
      const retire = (port: Port, owner?: Scope.Closeable, token?: string) =>
        locked(
          port,
          Effect.uninterruptible(
            Effect.gen(function* () {
              const entry = HashMap.get(yield* Ref.get(listeners), port);
              if (
                Option.isNone(entry) ||
                (token !== undefined && entry.value.server.owner !== token) ||
                (owner && entry.value.scope !== owner)
              )
                return Disposal.make({ port, action: "absent" });
              if (!owner && entry.value.expiry)
                yield* Fiber.interrupt(entry.value.expiry);
              yield* Scope.close(entry.value.scope, Exit.void).pipe(
                Effect.ensuring(Ref.update(listeners, HashMap.remove(port))),
              );
              return Disposal.make({ port, action: "stopped" });
            }),
          ),
        );
      // Pin this listener instance under the port lock. A wait must never
      // block stop or follow a subsequent binding of the same port.
      const listener = (port: Port) =>
        locked(
          port,
          Effect.gen(function* () {
            const entry = HashMap.get(yield* Ref.get(listeners), port);
            if (Option.isNone(entry)) return yield* new ServerClosed();
            return entry.value.server;
          }),
        );
      const list = Effect.map(Ref.get(listeners), (entries) =>
        Listeners.make({
          ports: Array.from(HashMap.keys(entries)).sort((a, b) => a - b),
        }),
      );
      return Session.of({
        listener,
        list,
        register,
        start,
        stop: ({ port, owner }: Stop) => retire(port, undefined, owner),
        empty: Effect.map(Ref.get(listeners), HashMap.isEmpty),
      });
    }),
  );
}
