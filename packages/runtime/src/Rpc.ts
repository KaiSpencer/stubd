import { Effect, Layer } from "effect";
import { RpcClient, RpcSerialization, RpcServer } from "effect/rpc";
import { Api } from "@stubd/core";
import { Session } from "./Session";

export const host = Effect.gen(function* () {
  const session = yield* Session;
  const handle = yield* RpcServer.toHttpEffect(Api).pipe(
    Effect.provide(
      Layer.merge(
        Api.toLayer({ register: session.register, stop: session.stop }),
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
