import { Clock, Effect, Schema, Scope } from "effect";
import * as Engine from "@stubd/core/engine";
import {
  counters,
  randomUuid,
  ApplyInput,
  Applied,
  type ApplyOptions,
  RemoveInput,
  ResetInput,
  Removed,
  Reset,
  strict,
  invalidField,
  exactRule,
  exportRoute,
  FixtureSchema,
  type FixtureData,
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
export const makeServer = Effect.fn("Server.make")(function* (
  requested = 0,
  initial?: FixtureData,
) {
  const input = yield* Schema.decodeUnknownEffect(RequestedPort)(
    requested,
  ).pipe(Effect.mapError(invalid));
  const { listen, disconnect } = yield* Transport;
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
  const clock = yield* Clock.Clock;
  let checks = counters({ version: 1, routes: [] }, true, clock);
  const restart = Effect.gen(function* () {
    const { rules, ids } = yield* engine.definitions.pipe(
      Effect.mapError(() => new ServerClosed()),
    );
    checks = counters(
      { version: 1, routes: rules.map(exportRoute) },
      true,
      clock,
    );
    ids.forEach((id, index) => checks.register(index, id));
  });
  const clear = Effect.tap(history.clear, () => restart);
  const check = (strictMode = false) =>
    Effect.map(
      engine.definitions.pipe(Effect.mapError(() => new ServerClosed())),
      () => checks.report(0, strictMode),
    );
  const closed = () => new ServerClosed();
  const owner = yield* randomUuid;
  const apply = Effect.fn("Server.apply")(function* (
    raw: unknown,
    options: ApplyOptions = {},
  ) {
    const { fixture, mode, revision } = yield* Schema.decodeUnknownEffect(
      ApplyInput,
    )({ ...options, fixture: raw }, strict).pipe(Effect.mapError(invalid));
    const batch = fixture.routes.map(
      ({
        method,
        path,
        match,
        priority,
        response,
        template = true,
        name,
        expect,
      }) => {
        const rule = exactRule(
          method,
          path,
          { ...response, template },
          { ...match, ...(priority === undefined ? {} : { priority }) },
        );
        return {
          ...rule,
          ...(name ? { name } : {}),
          ...(expect ? { expect } : {}),
        };
      },
    );
    const outcome = yield* engine
      .apply(batch, mode === "merge", fixture.name, revision)
      .pipe(Effect.mapError(closed));
    if (typeof outcome === "string")
      return yield* invalidField(outcome, "routes");
    yield* restart;
    return Applied.make(outcome);
  });
  const initialResult = initial
    ? yield* apply(initial).pipe(Effect.catchTag("ServerClosed", Effect.die))
    : undefined;
  const remove = Effect.fn("Server.remove")(function* (raw: RemoveInput) {
    const selector = yield* Schema.decodeUnknownEffect(RemoveInput)(
      raw,
      strict,
    ).pipe(Effect.mapError(invalid));
    const result = yield* engine
      .edit(selector, true)
      .pipe(Effect.mapError(closed));
    if (!result) return yield* invalidField("RULE_NOT_FOUND", "ruleId");
    yield* restart;
    return Removed.make({ revision: result.revision, ruleId: result.ruleId });
  });
  const reset = Effect.fn("Server.reset")(function* (raw: ResetInput = {}) {
    const selector = yield* Schema.decodeUnknownEffect(ResetInput)(
      raw,
      strict,
    ).pipe(Effect.mapError(invalid));
    const result = yield* engine
      .edit(selector, false)
      .pipe(Effect.mapError(closed));
    if (!result) return yield* invalidField("RULE_NOT_FOUND", "ruleId");
    if (selector.clear) yield* clear;
    return Reset.make(result);
  });
  const dump = Effect.gen(function* () {
    const { title, rules } = yield* engine.definitions.pipe(
      Effect.mapError(closed),
    );
    return yield* Schema.decodeUnknownEffect(FixtureSchema)(
      {
        version: 1,
        ...(title ? { name: title } : {}),
        routes: rules.map(exportRoute),
      },
      strict,
    ).pipe(Effect.mapError(invalid));
  });
  yield* server
    .serve(
      httpAdapter(engine.resolve, history, () => checks.observe, disconnect),
    )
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
  const rules = engine.inspect.pipe(
    Effect.mapError(() => new ServerClosed()),
    Effect.map((rules) => Rules.make(rules)),
  );
  const { requests, verify, waitFor, capture } = history;
  return {
    port,
    url,
    owner,
    initialResult,
    report: (code: number, strictMode: boolean) =>
      checks.report(code, strictMode),
    check,
    apply,
    remove,
    reset,
    export: dump,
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
