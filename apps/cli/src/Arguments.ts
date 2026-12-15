import { Config, Effect, Option, Schema } from "effect";
import { Argument, type Command, Flag, CliError } from "effect/cli";
import {
  stopTarget,
  invalidField,
  HeaderName,
  type Method,
  target,
} from "@stubd/core";

const session = Flag.String("session").pipe(
  Flag.withFallbackConfig(
    Config.String("STUBD_SESSION").pipe(Config.withDefault("default")),
  ),
);
const format = Flag.ChoiceWithValue("format", [
  ["text", "text"],
  ["json", "json"],
] as const).pipe(Flag.withDefault("text"));
const matchFlags = {
  query: Flag.String("query").pipe(Flag.atLeast(0)),
  matchHeader: Flag.String("match-header").pipe(Flag.atLeast(0)),
  matchJson: Flag.String("match-json").pipe(Flag.optional),
  matchJsonExact: Flag.String("match-json-exact").pipe(Flag.optional),
};

export const common = { session, format };
export const addressed = { ...common, address: Argument.String("target") };
export const routeArgs = {
  address: Argument.String("target"),
  fault: Flag.String("fault").pipe(Flag.optional),
  stream: Flag.String("stream").pipe(Flag.optional),
  state: Flag.String("state").pipe(Flag.optional),
  setState: Flag.String("set-state").pipe(Flag.optional),
  ...matchFlags,
  template: Flag.Boolean("template").pipe(Flag.withDefault(false)),
  priority: Flag.String("priority").pipe(Flag.optional),
  text: Flag.String("text").pipe(Flag.optional),
  json: Flag.String("json").pipe(Flag.optional),
  status: Flag.String("status").pipe(Flag.optional),
  next: Flag.String("then").pipe(Flag.atLeast(0)),
  delay: Flag.String("delay-ms").pipe(Flag.optional),
  ttl: Flag.String("ttl-ms").pipe(Flag.optional),
  header: Flag.String("header").pipe(Flag.atLeast(0)),
  session,
  format,
};
export const captureArgs = {
  ...addressed,
  query: Flag.Boolean("query").pipe(Flag.withDefault(false)),
  headers: Flag.String("header").pipe(Flag.atLeast(0)),
  enabled: Argument.String("mode"),
};
export const filtered = {
  ...addressed,
  ...matchFlags,
  rule: Flag.String("rule").pipe(Flag.optional),
  explain: Flag.Boolean("explain").pipe(Flag.withDefault(false)),
  unmatched: Flag.Boolean("unmatched").pipe(Flag.withDefault(false)),
  method: Flag.String("method").pipe(Flag.optional),
  matched: Flag.String("matched").pipe(Flag.optional),
};

type Parsed<C extends Command.Command.Config> = Command.Command.Config.Infer<C>;

const parseJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Json),
);
const parseStatus = Schema.decodeUnknownEffect(
  Schema.String.check(Schema.isPattern(/^[0-9]{3}$/u)).pipe(
    Schema.decodeTo(Schema.FiniteFromString),
  ),
);
const parseFlag = <A>(
  flag: Option.Option<string>,
  parse: (value: string) => Effect.Effect<A, Schema.SchemaError>,
  field: "json" | "status",
) =>
  Option.isSome(flag)
    ? parse(flag.value).pipe(
        Effect.mapError(() =>
          invalidField(
            field === "json" ? "INVALID_JSON" : "INVALID_STATUS",
            field,
          ),
        ),
      )
    : Effect.succeed(undefined);
const numeric = (raw: string, field: string) =>
  Schema.decodeUnknownEffect(
    Schema.String.check(Schema.isPattern(/^[0-9]+$/)).pipe(
      Schema.decodeTo(Schema.FiniteFromString),
    ),
  )(raw).pipe(Effect.mapError(() => invalidField("INVALID_FIELD", field)));
const parseHeaders = Effect.fnUntraced(function* (lines: readonly string[]) {
  const headers = new Map<string, string>();
  for (const line of lines) {
    const split = line.indexOf(":");
    const rawName = line.slice(0, split);
    const name = rawName.toLowerCase();
    if (split < 1 || !Schema.is(HeaderName)(rawName) || headers.has(name))
      return yield* invalidField("INVALID_HEADER", "headers");
    headers.set(name, line.slice(split + 1));
  }
  return Object.fromEntries(headers);
});
const matchInput = Effect.fnUntraced(function* (o: Parsed<typeof matchFlags>) {
  const query = new Map<string, string[]>();
  for (const pair of o.query) {
    const split = pair.indexOf("=");
    if (split < 0) return yield* invalidField("INVALID_FIELD", "query");
    const key = pair.slice(0, split);
    const values = query.get(key) ?? [];
    values.push(pair.slice(split + 1));
    query.set(key, values);
  }
  const json = yield* parseFlag(o.matchJson, parseJson, "json");
  const jsonExact = yield* parseFlag(o.matchJsonExact, parseJson, "json");
  return {
    ...(query.size ? { query: Object.fromEntries(query) } : {}),
    ...(o.matchHeader.length
      ? { headers: yield* parseHeaders(o.matchHeader) }
      : {}),
    ...(json === undefined ? {} : { json }),
    ...(jsonExact === undefined ? {} : { jsonExact }),
  };
});

export const routeInput = Effect.fnUntraced(function* (
  method: Method,
  o: Parsed<typeof routeArgs>,
) {
  const input = yield* target(o.address);
  if (
    Option.isNone(o.text) &&
    Option.isNone(o.json) &&
    Option.isNone(o.status) &&
    Option.isNone(o.fault) &&
    Option.isNone(o.stream)
  )
    return yield* new CliError.ValidationError({
      message: "Specify --text, --json or --status for an empty response.",
    });
  const headers = yield* parseHeaders(o.header);
  const match = yield* matchInput(o);
  const priority = Option.isSome(o.priority)
    ? yield* Schema.decodeUnknownEffect(Schema.FiniteFromString)(
        o.priority.value,
      ).pipe(Effect.mapError(() => invalidField("INVALID_FIELD", "priority")))
    : undefined;
  const json = yield* parseFlag(o.json, parseJson, "json");
  const status = yield* parseFlag(o.status, parseStatus, "status");
  return {
    ...input,
    ...(Option.isSome(o.fault) ? { fault: o.fault.value } : {}),
    ...(Option.isSome(o.stream)
      ? { stream: yield* parseFlag(o.stream, parseJson, "json") }
      : {}),
    ...(Option.isSome(o.setState) ? { setState: o.setState.value } : {}),
    ...(o.template ? { template: true } : {}),
    ...(o.next.length
      ? {
          next: yield* Effect.forEach(o.next, (v) =>
            parseJson(v).pipe(
              Effect.mapError(() => invalidField("INVALID_JSON", "next")),
            ),
          ),
        }
      : {}),
    ...(Option.isSome(o.delay)
      ? { delayMs: yield* numeric(o.delay.value, "delayMs") }
      : {}),
    ...(Option.isSome(o.ttl)
      ? { ttlMs: yield* numeric(o.ttl.value, "ttlMs") }
      : {}),
    method,
    ...(Option.isSome(o.text) ? { text: o.text.value } : {}),
    ...(json === undefined ? {} : { json }),
    ...(status === undefined ? {} : { status }),
    headers,
    match: {
      ...match,
      ...(Option.isSome(o.state) ? { state: o.state.value } : {}),
      ...(priority === undefined ? {} : { priority }),
    },
  };
});

export const captureInput = Effect.fnUntraced(function* (
  o: Parsed<typeof captureArgs>,
) {
  const { port } = yield* stopTarget(o.address);
  const enabled = yield* Schema.decodeUnknownEffect(
    Schema.Literals(["on", "off"]).transform([true, false]),
  )(o.enabled).pipe(
    Effect.mapError(() => invalidField("INVALID_FIELD", "enabled")),
  );
  return { port, enabled, query: o.query, headers: o.headers };
});

export const filters = Effect.fnUntraced(function* (
  options: Parsed<typeof filtered> & {
    times?: string;
    timeoutMs?: string;
  },
) {
  const { address, method, matched, times, timeoutMs } = options;
  const location = address.includes("/")
    ? yield* target(address)
    : yield* stopTarget(address);
  if (options.unmatched && Option.isSome(matched))
    return yield* invalidField("INVALID_FIELD", "matched");
  return {
    ...location,
    ...(yield* matchInput(options)),
    explain: options.explain,
    ...(options.unmatched ? { matched: false } : {}),
    ...(Option.isSome(options.rule) ? { ruleId: options.rule.value } : {}),
    ...(Option.isSome(method) ? { method: method.value } : {}),
    ...(Option.isSome(matched)
      ? {
          matched: yield* Schema.decodeUnknownEffect(
            Schema.Literals(["true", "false"]).transform([true, false]),
          )(matched.value).pipe(
            Effect.mapError(() => invalidField("INVALID_FIELD", "matched")),
          ),
        }
      : {}),
    ...(times === undefined ? {} : { times: yield* numeric(times, "times") }),
    ...(timeoutMs === undefined
      ? {}
      : { timeoutMs: yield* numeric(timeoutMs, "timeoutMs") }),
  };
});
