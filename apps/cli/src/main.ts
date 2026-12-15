#!/usr/bin/env bun
import { Effect } from "effect";
import { Command, CliOutput } from "effect/cli";
import { services, runMain } from "#platform";
import { version } from "../../../packages/stubd/package.json";
import { root } from "./Commands";
import { printFailure } from "./Presentation";
import { classify } from "./Failures";
import { daemon } from "./Daemon";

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
    : Command.runWith(
        root(version, childArgs, (code) => {
          process.exitCode = code;
        }),
        { version, renderErrors: !json },
      )(args).pipe(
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
        yield* printFailure(error, cause, json);
      }),
    ),
  ),
  { disableErrorReporting: true },
);
