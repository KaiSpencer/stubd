import { Effect } from "effect";
import { Command, Flag } from "effect/cli";
import {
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
        " on :port/path. Use :0 for an ephemeral port. Supply --text, --json or just --status. Repeat --header 'Name: value' for distinct headers. Use --delay-ms for latency, repeat --then with JSON responses, and set --ttl-ms on :0 to expire the listener.",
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
const { session } = common;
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

export const root = (version: string) =>
  Command.make("stubd").pipe(
    Command.withSubcommands([
      ...methods.map(route),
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
      Command.make("describe", {}, () =>
        printJson({
          version,
          tools,
          cli: {
            ...Operations.examples,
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
            explain: ["requests", ":<port>", "--explain", "--format", "json"],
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
