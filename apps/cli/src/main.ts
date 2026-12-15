#!/usr/bin/env bun
import * as Files from "./FixtureFile";
import {
  FileSystem,
  Cause,
  Config,
  Console,
  Effect,
  Option,
  Schema,
} from "effect";
import { Argument, Command, Flag, CliOutput, CliError } from "effect/cli";
import {
  jsonSchema,
  decodeFixture,
  stopTarget,
  invalidField,
  HeaderName,
  methods,
  type Method,
  target,
  type Registration,
  type InvalidTarget,
  type inspections,
  type Disposal,
} from "@stubd/core";
import { services, runMain } from "#platform";
import { version } from "../package.json";
import * as Operations from "./Operations";
import { DaemonClient } from "./DaemonClient";
import { classify } from "./Failures";
import { daemon } from "./Daemon";
import { mcp, tools } from "./Mcp";

const session = Flag.String("session").pipe(
  Flag.withFallbackConfig(
    Config.String("STUBD_SESSION").pipe(Config.withDefault("default")),
  ),
);
const format = Flag.ChoiceWithValue("format", [
  ["text", "text"],
  ["json", "json"],
] as const).pipe(Flag.withDefault("text"));
const print = (result: Registration | Disposal, mode: string) =>
  Console.log(
    mode === "json"
      ? JSON.stringify(result)
      : `${result.action} ${result._tag === "Registered" ? result.url : ":" + result.port}`,
  );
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
const matchFlags = {
  query: Flag.String("query").pipe(Flag.atLeast(0)),
  matchHeader: Flag.String("match-header").pipe(Flag.atLeast(0)),
  matchJson: Flag.String("match-json").pipe(Flag.optional),
  matchJsonExact: Flag.String("match-json-exact").pipe(Flag.optional),
};
type MatchFlags = {
  query: readonly string[];
  matchHeader: readonly string[];
  matchJson: Option.Option<string>;
  matchJsonExact: Option.Option<string>;
};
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
const matchInput = Effect.fnUntraced(function* (o: MatchFlags) {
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
const route = (method: Method) =>
  Command.make(
    method.toLowerCase(),
    {
      address: Argument.String("target"),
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
    },
    (o) =>
      Effect.gen(function* () {
        const input = yield* target(o.address);
        if (
          Option.isNone(o.text) &&
          Option.isNone(o.json) &&
          Option.isNone(o.status)
        )
          return yield* new CliError.ValidationError({
            message:
              "Specify --text, --json or --status for an empty response.",
          });
        const headers = yield* parseHeaders(o.header);
        const match = yield* matchInput(o);
        const priority = Option.isSome(o.priority)
          ? yield* Schema.decodeUnknownEffect(Schema.FiniteFromString)(
              o.priority.value,
            ).pipe(
              Effect.mapError(() => invalidField("INVALID_FIELD", "priority")),
            )
          : undefined;
        const json = yield* parseFlag(o.json, parseJson, "json");
        const status = yield* parseFlag(o.status, parseStatus, "status");
        const result = yield* Operations.stub({
          ...input,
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
          match: { ...match, ...(priority === undefined ? {} : { priority }) },
        });
        yield* print(result, o.format);
      }).pipe(Effect.provide(DaemonClient.layer(o.session))),
  ).pipe(
    Command.withDescription(
      "Serve " +
        method +
        " on :port/path. Use :0 for an ephemeral port. Supply --text, --json or just --status. Repeat --header 'Name: value' for distinct headers. Use --template to interpolate response values, --delay-ms for latency, repeat --then with JSON responses, and set --ttl-ms on :0 to expire the listener.",
    ),
  );
const stop = Command.make(
  "stop",
  { address: Argument.String("target"), session, format },
  (o) =>
    Effect.gen(function* () {
      const rule = yield* stopTarget(o.address);
      yield* print(yield* Operations.stop(rule), o.format);
    }).pipe(Effect.provide(DaemonClient.layer(o.session))),
).pipe(Command.withDescription("Release a listener by :port"));
const { list, rules, clear, capture, requests, verify, waitFor } =
  Operations.definitions;
const common = { session, format };
const addressed = { ...common, address: Argument.String("target") };
const filtered = {
  ...addressed,
  ...matchFlags,
  rule: Flag.String("rule").pipe(Flag.optional),
  explain: Flag.Boolean("explain").pipe(Flag.withDefault(false)),
  unmatched: Flag.Boolean("unmatched").pipe(Flag.withDefault(false)),
  method: Flag.String("method").pipe(Flag.optional),
  matched: Flag.String("matched").pipe(Flag.optional),
};
const filters = Effect.fnUntraced(function* (
  options: MatchFlags & {
    rule: Option.Option<string>;
    explain: boolean;
    unmatched: boolean;
    address: string;
    method: Option.Option<string>;
    matched: Option.Option<string>;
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
type Inspection = (typeof Operations.definitions)[keyof typeof inspections];
const inspect = (
  operation: Inspection,
  options: { session: string; format: string },
  input: Effect.Effect<unknown, InvalidTarget>,
) =>
  Effect.gen(function* () {
    const result = yield* operation.run(yield* input);
    if (options.format === "json")
      return yield* Console.log(JSON.stringify(result));
    switch (result._tag) {
      case "Listeners":
        return yield* Console.log(
          result.ports.map((p) => ":" + p).join("\n") || "No listeners",
        );
      case "Rules":
        return yield* Console.log(
          result.rules
            .map((r) =>
              [
                r.ruleId,
                ...(r.name ? [r.name] : []),
                r.method,
                r.path,
                "→",
                r.status,
                "priority",
                r.priority,
                r.conditions.join(", ") || "default",
              ].join(" "),
            )
            .join("\n") || "No rules",
        );
      case "Verified":
        return yield* Console.log("Verified", result.count, "requests");
      case "Cleared":
        return yield* Console.log("Cleared", result.count, "requests");
      case "Capturing":
        return yield* Console.log(
          "Body capture",
          result.enabled ? "on" : "off",
        );
      case "History":
      case "Observed":
        return yield* Console.log(JSON.stringify(result, null, 2));
    }
  }).pipe(Effect.provide(DaemonClient.layer(options.session)));
const file = Argument.String("file");
const optionalName = Flag.String("name").pipe(Flag.optional);
const selector = (id: Option.Option<string>, name: Option.Option<string>) => ({
  ...(Option.isSome(id) ? { ruleId: id.value } : {}),
  ...(Option.isSome(name) ? { name: name.value } : {}),
});
const root = Command.make("stubd").pipe(
  Command.withSubcommands([
    ...methods.map(route),
    Command.make("validate", { file, format }, (o) =>
      Effect.gen(function* () {
        const result = yield* Operations.validate(yield* Files.load(o.file));
        yield* Console.log(
          o.format === "json"
            ? JSON.stringify(result)
            : "Valid fixture · " + result.count + " routes",
        );
      }),
    ).pipe(Command.withDescription("Validate a JSON fixture offline")),
    Command.make(
      "start",
      {
        ...common,
        file,
        port: Flag.Int("port").pipe(Flag.withDefault(0)),
        ttl: Flag.Int("ttl-ms").pipe(Flag.optional),
        watch: Flag.Boolean("watch").pipe(Flag.withDefault(false)),
      },
      (o) =>
        Effect.gen(function* () {
          if (o.watch) {
            if (Option.isSome(o.ttl))
              return yield* invalidField("INVALID_FIELD", "ttlMs");
            return yield* Effect.scoped(Files.watch(o.file, o.port, o.format));
          }
          const fixture = yield* decodeFixture(yield* Files.load(o.file));
          const result = yield* Operations.definitions.start.run({
            fixture,
            port: o.port,
            ...(Option.isSome(o.ttl) ? { ttlMs: o.ttl.value } : {}),
          });
          yield* Files.display(result, o.format, fixture);
        }).pipe(Effect.provide(DaemonClient.layer(o.session))),
    ).pipe(
      Command.withDescription(
        "Start a fixture on a new port. Use --watch for live reload.",
      ),
    ),
    Command.make(
      "apply",
      {
        ...addressed,
        file,
        merge: Flag.Boolean("merge").pipe(Flag.withDefault(false)),
        revision: Flag.Int("revision").pipe(Flag.optional),
      },
      (o) =>
        Effect.gen(function* () {
          const result = yield* Operations.definitions.apply.run({
            ...(yield* stopTarget(o.address)),
            fixture: yield* Files.load(o.file),
            mode: o.merge ? "merge" : "replace",
            ...(Option.isSome(o.revision)
              ? { revision: o.revision.value }
              : {}),
          });
          yield* Console.log(
            o.format === "json"
              ? JSON.stringify(result)
              : `Applied revision ${result.revision} · ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged, ${result.removed} removed`,
          );
        }).pipe(Effect.provide(DaemonClient.layer(o.session))),
    ).pipe(Command.withDescription(Operations.definitions.apply.description)),
    Command.make(
      "export",
      { ...addressed, output: Flag.String("output").pipe(Flag.optional) },
      (o) =>
        Effect.gen(function* () {
          const fixture = yield* Operations.definitions.export.run(
            yield* stopTarget(o.address),
          );
          const data = JSON.stringify(
            fixture,
            null,
            o.format === "json" ? 0 : 2,
          );
          if (Option.isNone(o.output)) return yield* Console.log(data);
          const fs = yield* FileSystem.FileSystem;
          yield* fs
            .writeFileString(o.output.value, data + "\n", {
              flag: "wx",
              mode: 0o600,
            })
            .pipe(
              Effect.mapError(() => invalidField("INVALID_FIELD", "output")),
            );
        }).pipe(Effect.provide(DaemonClient.layer(o.session))),
    ).pipe(Command.withDescription(Operations.definitions.export.description)),
    Command.make(
      "remove",
      {
        ...addressed,
        id: Argument.String("id").pipe(Argument.optional),
        name: optionalName,
      },
      (o) =>
        Effect.gen(function* () {
          const result = yield* Operations.definitions.remove.run({
            ...(yield* stopTarget(o.address)),
            ...selector(o.id, o.name),
          });
          yield* Console.log(
            o.format === "json"
              ? JSON.stringify(result)
              : "Removed " + result.ruleId,
          );
        }).pipe(Effect.provide(DaemonClient.layer(o.session))),
    ).pipe(Command.withDescription(Operations.definitions.remove.description)),
    Command.make(
      "reset",
      {
        ...addressed,
        id: Flag.String("rule").pipe(Flag.optional),
        name: optionalName,
        clear: Flag.Boolean("clear").pipe(Flag.withDefault(false)),
      },
      (o) =>
        Effect.gen(function* () {
          const result = yield* Operations.definitions.reset.run({
            ...(yield* stopTarget(o.address)),
            ...selector(o.id, o.name),
            clear: o.clear,
          });
          yield* Console.log(
            o.format === "json"
              ? JSON.stringify(result)
              : "Reset " + result.count + " rules",
          );
        }).pipe(Effect.provide(DaemonClient.layer(o.session))),
    ).pipe(Command.withDescription(Operations.definitions.reset.description)),
    Command.make(
      "run",
      { file, env: Flag.String("env").pipe(Flag.withDefault("STUBD_URL")) },
      (o) =>
        Effect.scoped(Files.runChild(o.file, o.env, childArgs)).pipe(
          Effect.map((code) => {
            process.exitCode = Number(code);
          }),
        ),
    ).pipe(
      Command.withDescription(
        "Run a command with a temporary fixture. Pass -- followed by the command and arguments.",
      ),
    ),

    Command.make("list", common, (o) =>
      inspect(list, o, Effect.succeed({})),
    ).pipe(Command.withDescription(list.description)),
    Command.make("rules", addressed, (o) =>
      inspect(rules, o, stopTarget(o.address)),
    ).pipe(Command.withDescription(rules.description)),
    Command.make("clear", addressed, (o) =>
      inspect(clear, o, stopTarget(o.address)),
    ).pipe(Command.withDescription(clear.description)),
    Command.make(
      "capture",
      {
        ...addressed,
        query: Flag.Boolean("query").pipe(Flag.withDefault(false)),
        headers: Flag.String("header").pipe(Flag.atLeast(0)),
        enabled: Argument.String("mode"),
      },
      (o) =>
        inspect(
          capture,
          o,
          Effect.gen(function* () {
            const { port } = yield* stopTarget(o.address);
            const enabled = yield* Schema.decodeUnknownEffect(
              Schema.Literals(["on", "off"]).transform([true, false]),
            )(o.enabled).pipe(
              Effect.mapError(() => invalidField("INVALID_FIELD", "enabled")),
            );
            return { port, enabled, query: o.query, headers: o.headers };
          }),
        ),
    ).pipe(Command.withDescription(capture.description)),
    Command.make("requests", filtered, (o) =>
      inspect(requests, o, filters(o)),
    ).pipe(Command.withDescription(requests.description)),
    Command.make("verify", { ...filtered, times: Flag.String("times") }, (o) =>
      inspect(verify, o, filters(o)),
    ).pipe(Command.withDescription(verify.description)),
    Command.make(
      "wait-for",
      {
        ...filtered,
        timeoutMs: Flag.String("timeout-ms").pipe(Flag.withDefault("5000")),
      },
      (o) => inspect(waitFor, o, filters(o)),
    ).pipe(Command.withDescription(waitFor.description)),
    stop,
    Command.make(
      "describe",
      { topic: Argument.String("topic").pipe(Argument.optional) },
      ({ topic }) =>
        Option.isSome(topic)
          ? Console.log(
              JSON.stringify(
                topic.value === "fixture"
                  ? jsonSchema()
                  : (tools.find((t) => t.name === topic.value) ?? {}),
              ),
            )
          : Console.log(
              JSON.stringify({
                version,
                tools,
                cli: {
                  ...Operations.examples,
                  run: [
                    "run",
                    "api.stubd.json",
                    "--env",
                    "API_URL",
                    "--",
                    "npm",
                    "test",
                  ],
                  watch: ["start", "api.stubd.json", "--watch"],
                  conditional: [
                    "post",
                    ":0/orders/:id/pay",
                    "--query",
                    "mode=test",
                    "--match-header",
                    "X-Version: 2",
                    "--match-json",
                    '{"card":"declined"}',
                    "--status",
                    "402",
                    "--format",
                    "json",
                  ],
                  explain: [
                    "requests",
                    ":<port>",
                    "--explain",
                    "--format",
                    "json",
                  ],
                  verifyRule: [
                    "verify",
                    ":<port>",
                    "--rule",
                    "<ruleId>",
                    "--times",
                    "1",
                    "--format",
                    "json",
                  ],
                  session:
                    "Use STUBD_SESSION or --session to isolate a task. Stop each allocated port.",
                },
              }),
            ),
    ),
    Command.make("mcp", { session }, (o) =>
      mcp.pipe(Effect.provide(DaemonClient.layer(o.session))),
    ),
  ]),
);
const args = process.argv.slice(2);
const childArgs =
  args[0] === "run" && args.includes("--")
    ? args.splice(args.indexOf("--")).slice(1)
    : [];
const json = args.some(
  (arg, i) =>
    arg === "--format=json" || (arg === "--format" && args[i + 1] === "json"),
);
const program: Effect.Effect<void, unknown> =
  args[0] === "_daemon"
    ? daemon(args[1] ?? "").pipe(Effect.provide(services))
    : Command.runWith(root, { version, renderErrors: !json })(args).pipe(
        Effect.provide(services),
        Effect.provideService(
          CliOutput.Presenter,
          json ? { present: () => Effect.void } : CliOutput.defaultPresenter,
        ),
      );
runMain(
  program.pipe(
    Effect.catchCause((cause) =>
      Effect.gen(function* () {
        const error = classify(cause);
        if (!error) return;
        process.exitCode = error._tag === "InternalError" ? 1 : 2;
        if (json) yield* Console.log(JSON.stringify(error));
        else if (error._tag === "InvalidTarget") {
          for (const issue of error.issues)
            yield* Console.error(
              issue.code,
              issue.path.join("."),
              issue.message,
              issue.suggestion,
            );
        } else if (
          error._tag !== "InvalidCommand" ||
          Option.getOrUndefined(Cause.findErrorOption(cause)) instanceof
            CliError.ValidationError
        )
          yield* Console.error(error.message, error.suggestion);
      }),
    ),
  ),
  { disableErrorReporting: true },
);
