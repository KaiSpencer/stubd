#!/usr/bin/env bun
import { Config, Console, Effect } from "effect";
import { Argument, Command, Flag, CliOutput } from "effect/cli";
import {
  decodeGet,
  stopTarget,
  target,
  type Registration,
  type Disposal,
} from "@stubd/core";
import { services, runMain } from "#platform";
import { version } from "../package.json";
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
      const client = yield* DaemonClient;
      yield* print(yield* client.get(rule), o.format);
    }).pipe(Effect.provide(DaemonClient.layer(o.session))),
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
      const rule = yield* stopTarget(o.address);
      const client = yield* DaemonClient;
      yield* print(yield* client.stop(rule), o.format);
    }).pipe(Effect.provide(DaemonClient.layer(o.session))),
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
        else if (error._tag !== "InvalidCommand")
          yield* Console.error(error.message, error.suggestion);
      }),
    ),
  ),
  { disableErrorReporting: true },
);
