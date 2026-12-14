import { Effect, Schema } from "effect";
import * as Engine from "@stubd/core/engine";
import {
  decodeSdkGet,
  invalid,
  ListenerUrl,
  ListenFailed,
  Port,
  PortInUse,
  Registration,
  RequestedPort,
  ServerClosed,
  type ResponseBody,
} from "@stubd/core";
import { httpAdapter } from "./HttpAdapter";
import { Transport } from "./Transport";

const occupied = Schema.is(
  Schema.Struct({ code: Schema.Literal("EADDRINUSE") }),
);
export const makeServer = Effect.fn("Server.make")(function* (requested = 0) {
  const input = yield* Schema.decodeUnknownEffect(RequestedPort)(
    requested,
  ).pipe(Effect.mapError(invalid));
  const { listen } = yield* Transport;
  const server = yield* listen(input).pipe(
    Effect.mapError((e) =>
      occupied(e.cause)
        ? new PortInUse({ port: input })
        : new ListenFailed({ port: input }),
    ),
  );
  if (server.address._tag === "UnixPathAddress")
    return yield* new ListenFailed({ port: input });
  const port = yield* Schema.decodeUnknownEffect(Port)(
    server.address.port,
  ).pipe(Effect.mapError(() => new ListenFailed({ port: input })));
  const url = ListenerUrl.make(`http://127.0.0.1:${port}`);
  const engine = yield* Engine.make;
  yield* server.serve(httpAdapter(engine.resolve));
  const register = Effect.fnUntraced(function* (rule: Engine.GetRule) {
    const action = yield* engine
      .register(rule)
      .pipe(Effect.mapError(() => new ServerClosed()));
    return Registration.make({
      port,
      url: ListenerUrl.make(url + rule.path),
      action,
    });
  });
  const get = Effect.fn("Server.get")(function* (
    path: string,
    response: ResponseBody,
  ) {
    return yield* register(yield* decodeSdkGet(path, response));
  });
  return { port, url, get, register };
});
