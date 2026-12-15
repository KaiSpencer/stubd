import { RunReport } from "./RunReport";
import * as Files from "./FixtureFile";
import { Console, FileSystem, Option, Effect, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import {
  jsonSchema,
  decodeFixture,
  invalidField,
  stopTarget,
  methods,
  type Method,
  type InvalidTarget,
  type inspections,
} from "@stubd/core";
import {
  common,
  addressed,
  filtered,
  routeArgs,
  routeInput,
  captureArgs,
  captureInput,
  filters,
} from "./Arguments";
import { print, printJson } from "./Presentation";
import * as Operations from "./Operations";
import { DaemonClient } from "./DaemonClient";
import { mcp, tools } from "./Mcp";

const route = (method: Method) =>
  Command.make(method.toLowerCase(), routeArgs, (o) =>
    Effect.gen(function* () {
      const result = yield* Operations.stub(yield* routeInput(method, o));
      yield* print(result, o.format);
    }).pipe(Effect.provide(DaemonClient.layer(o.session))),
  ).pipe(
    Command.withDescription(
      "Serve " +
        method +
        " on :port/path. Use :0 for an ephemeral port. Supply --text, --json, --stream JSON, --fault reset|drop or just --status. Use --state and --set-state for scenarios. Repeat --header 'Name: value' for distinct headers. Use --template to interpolate response values, --delay-ms for latency, repeat --then with JSON responses, and set --ttl-ms on :0 to expire the listener.",
    ),
  );

const stop = Command.make("stop", addressed, (o) =>
  Effect.gen(function* () {
    const rule = yield* stopTarget(o.address);
    yield* print(yield* Operations.stop(rule), o.format);
  }).pipe(Effect.provide(DaemonClient.layer(o.session))),
).pipe(Command.withDescription("Release a listener by :port"));

const { list, rules, clear, capture, requests, verify, waitFor } =
  Operations.definitions;
const { session, format } = common;
const file = Argument.String("file");
const optionalName = Flag.String("name").pipe(Flag.optional);
const selector = (id: Option.Option<string>, name: Option.Option<string>) => ({
  ...(Option.isSome(id) ? { ruleId: id.value } : {}),
  ...(Option.isSome(name) ? { name: name.value } : {}),
});

type Inspection = (typeof Operations.definitions)[keyof typeof inspections];
const inspect = (
  operation: Inspection,
  options: { session: string; format: string },
  input: Effect.Effect<unknown, InvalidTarget>,
) =>
  Effect.gen(function* () {
    const result = yield* operation.run(yield* input);
    yield* print(result, options.format);
  }).pipe(Effect.provide(DaemonClient.layer(options.session)));

export const root = (
  version: string,
  childArgs: readonly string[],
  setExitCode: (code: number) => void,
) =>
  Command.make("stubd").pipe(
    Command.withSubcommands([
      ...methods.map(route),
      Command.make("import-openapi", { file, format }, (o) =>
        Effect.gen(function* () {
          const fixture = yield* Operations.definitions.importOpenApi.run(
            yield* Files.load(o.file),
          );
          yield* Console.log(
            JSON.stringify(fixture, null, o.format === "json" ? 0 : 2),
          );
        }),
      ).pipe(
        Command.withDescription(
          Operations.definitions.importOpenApi.description,
        ),
      ),
      Command.make("lint", { file, format }, (o) =>
        Effect.gen(function* () {
          const result = yield* Operations.definitions.lint.run(
            yield* Files.load(o.file),
          );
          if (result.issues.length) setExitCode(2);
          yield* Console.log(
            o.format === "json"
              ? JSON.stringify(result)
              : result.issues
                  .map(
                    (i) =>
                      "routes[" +
                      i.index +
                      "] " +
                      i.code +
                      (i.related === undefined
                        ? ""
                        : " (routes[" + i.related + "])"),
                  )
                  .join("\n") || "No issues",
          );
        }),
      ).pipe(Command.withDescription(Operations.definitions.lint.description)),
      Command.make("explain", filtered, (o) =>
        Effect.gen(function* () {
          const result = yield* Operations.definitions.explain.run(
            yield* filters(o),
          );
          yield* Console.log(
            o.format === "json"
              ? JSON.stringify(result)
              : [
                  ...(result.dropped
                    ? [result.dropped + " earlier requests dropped"]
                    : []),
                  ...result.requests.map((r) =>
                    [
                      "#" +
                        r.id +
                        " " +
                        r.method +
                        " " +
                        (r.winner ?? "unmatched") +
                        " → " +
                        (r.status || "disconnected"),
                      ...r.reasons,
                      r.suggestion,
                    ].join("\n  "),
                  ),
                ].join("\n") || "No requests",
          );
        }).pipe(Effect.provide(DaemonClient.layer(o.session))),
      ).pipe(
        Command.withDescription(Operations.definitions.explain.description),
      ),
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
              return yield* Effect.scoped(
                Files.watch(o.file, o.port, o.format),
              );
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
      ).pipe(
        Command.withDescription(Operations.definitions.export.description),
      ),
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
      ).pipe(
        Command.withDescription(Operations.definitions.remove.description),
      ),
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
        {
          file,
          format,
          strict: Flag.Boolean("strict").pipe(
            Flag.withDefault(false),
            Flag.withDescription("Fail on unmatched requests."),
          ),
          env: Flag.String("env").pipe(Flag.withDefault("STUBD_URL")),
        },
        (o) =>
          Effect.scoped(
            Files.runChild(o.file, o.env, childArgs, o.strict, o.format),
          ).pipe(
            Effect.map((code) => {
              setExitCode(Number(code));
            }),
          ),
      ).pipe(
        Command.withDescription(
          "Run a command and check fixture expectations. With --format json, stdout contains only the report and child output goes to stderr. Pass -- followed by the command and arguments.",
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
      Command.make("capture", captureArgs, (o) =>
        inspect(capture, o, captureInput(o)),
      ).pipe(Command.withDescription(capture.description)),
      Command.make(
        "check",
        {
          ...addressed,
          strict: Flag.Boolean("strict").pipe(Flag.withDefault(false)),
        },
        (o) =>
          Effect.gen(function* () {
            const result = yield* Operations.definitions.check.run({
              ...(yield* stopTarget(o.address)),
              strict: o.strict,
            });
            yield* print(result, o.format);
            setExitCode(result.exitCode);
          }).pipe(Effect.provide(DaemonClient.layer(o.session))),
      ).pipe(Command.withDescription(Operations.definitions.check.description)),
      Command.make("requests", filtered, (o) =>
        inspect(requests, o, filters(o)),
      ).pipe(Command.withDescription(requests.description)),
      Command.make(
        "verify",
        { ...filtered, times: Flag.String("times") },
        (o) => inspect(verify, o, filters(o)),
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
            ? printJson(
                topic.value === "fixture"
                  ? jsonSchema()
                  : topic.value === "run"
                    ? Schema.toJsonSchemaDocument(RunReport).schema
                    : (tools.find((t) => t.name === topic.value) ?? {}),
              )
            : printJson({
                version,
                tools,
                cli: {
                  ...Operations.examples,
                  run: [
                    "run",
                    "api.stubd.json",
                    "--strict",
                    "--format",
                    "json",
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
                  requestDetails: [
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
      Command.make("mcp", { session }, (o) =>
        mcp.pipe(Effect.provide(DaemonClient.layer(o.session))),
      ),
    ]),
  );
