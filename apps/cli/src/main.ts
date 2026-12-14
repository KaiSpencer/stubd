#!/usr/bin/env bun
import { Cause, Config, Console, Effect, Option, Schema } from "effect";
import { Argument, Command, Flag, CliOutput, CliError } from "effect/cli";
import {
  stopTarget,
  methods,
  type Method,
  target,
  type Registration,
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
  message: string,
) =>
  Option.isSome(flag)
    ? parse(flag.value).pipe(
        Effect.mapError(() => new CliError.ValidationError({ message })),
      )
    : Effect.succeed(undefined);
const route = (method: Method) =>
  Command.make(
    method.toLowerCase(),
    {
      address: Argument.String("target"),
      text: Flag.String("text").pipe(Flag.optional),
      json: Flag.String("json").pipe(Flag.optional),
      status: Flag.String("status").pipe(Flag.optional),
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
        const headers = new Map<string, string>();
        for (const line of o.header) {
          const split = line.indexOf(":");
          const name = line.slice(0, split).toLowerCase();
          if (split < 1 || headers.has(name))
            return yield* new CliError.ValidationError({
              message: "Use --header 'Name: value' once per header name.",
            });
          headers.set(name, line.slice(split + 1));
        }
        const json = yield* parseFlag(
          o.json,
          parseJson,
          "Expected valid JSON for --json.",
        );
        const status = yield* parseFlag(
          o.status,
          parseStatus,
          "Expected a three-digit HTTP status for --status.",
        );
        const result = yield* Operations.stub({
          ...input,
          method,
          ...(Option.isSome(o.text) ? { text: o.text.value } : {}),
          ...(json === undefined ? {} : { json }),
          ...(status === undefined ? {} : { status }),
          headers: Object.fromEntries(headers),
        });
        yield* print(result, o.format);
      }).pipe(Effect.provide(DaemonClient.layer(o.session))),
  ).pipe(
    Command.withDescription(
      "Serve " +
        method +
        " on :port/path. Use :0 for an ephemeral port. Supply --text, --json or just --status. Repeat --header 'Name: value' for distinct headers.",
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
const root = Command.make("stubd").pipe(
  Command.withSubcommands([
    ...methods.map(route),
    stop,
    Command.make("describe", {}, () =>
      Console.log(
        JSON.stringify({
          version,
          tools,
          cli: {
            get: ["get", ":0/hello", "--text", "hello", "--format", "json"],
            post: [
              "post",
              ":0/items",
              "--json",
              '{"id":1}',
              "--status",
              "201",
              "--format",
              "json",
            ],
            stop: ["stop", ":<port>", "--format", "json"],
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
        else if (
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
