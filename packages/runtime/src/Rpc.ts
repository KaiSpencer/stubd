import { Effect, Layer } from "effect";
import { RpcClient, RpcSerialization, RpcServer } from "effect/rpc";
import { Api, ServerClosed } from "@stubd/core";
import { Session } from "./Session";

export const host = Effect.gen(function* () {
  const session = yield* Session;
  const handle = yield* RpcServer.toHttpEffect(Api).pipe(
    Effect.provide(
      Layer.merge(
        Api.toLayer({
          register: session.register,
          start: session.start,
          apply: ({ port, fixture, owner, ...options }) =>
            Effect.flatMap(session.listener(port), (s) =>
              owner !== undefined && s.owner !== owner
                ? Effect.fail(new ServerClosed())
                : s.apply(fixture, options),
            ),
          remove: ({ port, ...selector }) =>
            Effect.flatMap(session.listener(port), (s) => s.remove(selector)),
          reset: ({ port, ...selector }) =>
            Effect.flatMap(session.listener(port), (s) => s.reset(selector)),
          export: ({ port }) =>
            Effect.flatMap(session.listener(port), (s) => s.export),
          stop: session.stop,
          list: () => session.list,
          check: ({ port, strict }) =>
            Effect.flatMap(session.listener(port), (s) => s.check(strict)),
          rules: ({ port, owner }) =>
            Effect.flatMap(session.listener(port), (s) =>
              owner !== undefined && s.owner !== owner
                ? Effect.fail(new ServerClosed())
                : s.rules,
            ),
          clear: ({ port }) =>
            Effect.flatMap(session.listener(port), (s) => s.clear),
          capture: ({ port, ...input }) =>
            Effect.flatMap(session.listener(port), (s) => s.capture(input)),
          requests: ({ port, ...input }) =>
            Effect.flatMap(session.listener(port), (s) => s.requests(input)),
          verify: ({ port, ...input }) =>
            Effect.flatMap(session.listener(port), (s) => s.verify(input)),
          waitFor: ({ port, ...input }) =>
            Effect.flatMap(session.listener(port), (s) => s.waitFor(input)),
        }),
        RpcSerialization.layerJson,
      ),
    ),
  );
  return { handle, empty: session.empty };
});

const protocol = RpcClient.layerProtocolHttp({
  url: "http://localhost/rpc",
}).pipe(Layer.provide(RpcSerialization.layerJson));
export const connect = RpcClient.make(Api).pipe(Effect.provide(protocol));
