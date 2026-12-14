import { Effect, HashMap, Option, Ref, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  change,
  decodeGet,
  invalid,
  decodeBody,
  ListenerUrl,
  ListenFailed,
  Port,
  PortInUse,
  Registration,
  RequestedPort,
  ServerClosed,
  type Path,
  type ResponseBody,
} from "@stubd/core";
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
  const routes = yield* Ref.make(Option.some(HashMap.empty<string, string>()));
  yield* Effect.addFinalizer(() => Ref.set(routes, Option.none()));
  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (request.method !== "GET")
        return HttpServerResponse.empty({ status: 404 });
      const [path = ""] = request.url.split("?", 1);
      return Option.match(
        Option.flatMap(yield* Ref.get(routes), (map) => HashMap.get(map, path)),
        {
          onSome: (text) => HttpServerResponse.text(text),
          onNone: () => HttpServerResponse.empty({ status: 404 }),
        },
      );
    }),
  );
  const register = Effect.fnUntraced(function* (path: Path, text: string) {
    const result = yield* Ref.modify(routes, (state) => {
      if (Option.isNone(state))
        return [Option.none<Registration>(), state] as const;
      const action = change(
        Option.getOrUndefined(HashMap.get(state.value, path)),
        text,
      );
      return [
        Option.some(
          Registration.make({
            port,
            url: ListenerUrl.make(url + path),
            action,
          }),
        ),
        Option.some(HashMap.set(state.value, path, text)),
      ] as const;
    });
    if (Option.isNone(result)) return yield* new ServerClosed();
    return result.value;
  });
  const get = Effect.fn("Server.get")(function* (
    path: string,
    response: ResponseBody,
  ) {
    const body = yield* decodeBody(response);
    const rule = yield* decodeGet({ port, path, ...body });
    return yield* register(rule.path, rule.text);
  });
  return { port, url, get, register };
});
