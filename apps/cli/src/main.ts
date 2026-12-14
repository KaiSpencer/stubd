#!/usr/bin/env bun
import { Cause, Schema, Console, Effect, Exit } from "effect";
import { Argument, Command, Flag, CliError, CliOutput } from "effect/cli";
import {
  decodeGet,
  diagnostic,
  Failure,
  stopTarget,
  target,
  type Registration,
  type Disposal,
} from "@stubd/core";
import { services } from "#platform";
import { version } from "../package.json";
import { client, daemon } from "./Daemon";
import { mcp, tools } from "./Mcp";

class InvalidCommand extends Schema.TaggedError<InvalidCommand>()(
  "InvalidCommand",
  {
    code: Schema.tag("INVALID_COMMAND"),
    message: Schema.String,
    suggestion: Schema.tag("Run stubd --help"),
  },
) {}
const session = Flag.String("session").pipe(
  Flag.withDefault(process.env["STUBD_SESSION"] ?? "default"),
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
const get = Command.make(
  "get",
  {
    address: Argument.String("target"),
    text: Flag.String("text"),
    session,
    format,
  },
  (o) =>
    Effect.gen(function* () {
      const rule = yield* decodeGet({
        ...(yield* target(o.address)),
        text: o.text,
      });
      yield* print(yield* client(o.session).get(rule), o.format);
    }),
).pipe(
  Command.withDescription(
    "Serve text on :port/path. Use :0 for an ephemeral port.",
  ),
);
const stop = Command.make(
  "stop",
  { address: Argument.String("target"), session, format },
  (o) =>
    Effect.gen(function* () {
      const { port } = yield* stopTarget(o.address);
      yield* print(yield* client(o.session).stop(port), o.format);
    }),
).pipe(Command.withDescription("Release a listener by :port"));
const root = Command.make("stubd").pipe(
  Command.withSubcommands([
    get,
    stop,
    Command.make("describe", {}, () =>
      Console.log(
        JSON.stringify({
          version,
          tools,
          cli: {
            get: ["get", ":0/hello", "--text", "hello", "--format", "json"],
            stop: ["stop", ":<port>", "--format", "json"],
            session:
              "Use STUBD_SESSION or --session to isolate a task. Stop each allocated port.",
          },
        }),
      ),
    ),
    Command.make("mcp", { session }, (o) => mcp(o.session)),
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
const exit = await Effect.runPromiseExit(program);
if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
  const cause = Cause.squash(exit.cause);
  if (cause instanceof CliError.ShowHelp && cause.errors.length === 0)
    process.exit(0);
  const err = Schema.is(Failure)(cause)
    ? diagnostic(cause)
    : new InvalidCommand({
        message:
          cause instanceof CliError.ShowHelp
            ? cause.errors.map((e) => e.message).join("\n")
            : String(cause),
      });
  if (json) console.log(JSON.stringify(err));
  else if (Schema.is(Failure)(cause) || args[0] === "_daemon")
    console.error(err.message, err.suggestion);
  process.exitCode = 2;
}
