import { Effect, Schema, Scope } from "effect";
import * as Engine from "@stubd/core/engine";
import {
  decodeSdkRule,
  type Method,
  type MatchOptions,
  Rules,
  decodeRule,
  type Rule,
  invalid,
  ListenerUrl,
  ListenFailed,
  Port,
  PortInUse,
  Registration,
  RequestedPort,
  ServerClosed,
  type RouteResponse,
} from "@stubd/core";
import { makeHistory } from "./History";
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
  // Retire rule access before waiting for the transport to drain.
  const serving = yield* Scope.fork(yield* Effect.scope);
  const engine = yield* Engine.make;
  const history = yield* makeHistory;
  yield* server
    .serve(httpAdapter(engine.resolve, history))
    .pipe(Scope.provide(serving));
  const register = Effect.fnUntraced(function* (rule: Engine.RuleData) {
    const { action, ruleId } = yield* engine
      .save(rule)
      .pipe(Effect.mapError(() => new ServerClosed()));
    return Registration.make({
      port,
      url: ListenerUrl.make(`http://127.0.0.1:${port}${rule.match.path}`),
      action,
      ruleId,
    });
  });
  const route = (method: Method) =>
    Effect.fn("Server.route")(function* (
      path: string,
      response: RouteResponse,
      match?: MatchOptions,
    ) {
      return yield* register(
        yield* decodeSdkRule(method, path, response, match),
      );
    });
  const use = Effect.fn("Server.use")(function* (rule: Rule.Rule) {
    return yield* register(yield* decodeRule(rule));
  });
  const rules = engine.rules.pipe(
    Effect.mapError(() => new ServerClosed()),
    Effect.map((rules) => Rules.make({ rules })),
  );
  const { requests, verify, waitFor, clear, capture } = history;
  return {
    port,
    url,
    route,
    use,
    register,
    rules,
    requests,
    verify,
    waitFor,
    clear,
    capture,
  };
});
