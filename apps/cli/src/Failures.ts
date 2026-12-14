import { Cause, Config, Option, Schema } from "effect";
import { CliError } from "effect/cli";
import { diagnostic, Failure } from "@stubd/core";

class InvalidCommand extends Schema.TaggedError<InvalidCommand>()(
  "InvalidCommand",
  {
    code: Schema.tag("INVALID_COMMAND"),
    message: Schema.String,
    suggestion: Schema.tag("Run stubd --help"),
  },
) {}
class InvalidConfiguration extends Schema.TaggedError<InvalidConfiguration>()(
  "InvalidConfiguration",
  {
    code: Schema.tag("INVALID_CONFIGURATION"),
    message: Schema.tag("Invalid timing configuration."),
    suggestion: Schema.tag("Use integer milliseconds between 1 and 60000."),
  },
) {}
class InternalError extends Schema.TaggedError<InternalError>()(
  "InternalError",
  {
    code: Schema.tag("INTERNAL_ERROR"),
    message: Schema.tag("Unexpected internal failure."),
    suggestion: Schema.tag("Report the failure with your stubd version."),
  },
) {}
export function classify(cause: Cause.Cause<unknown>) {
  if (Cause.hasInterruptsOnly(cause)) return;
  if (Cause.hasDies(cause)) return new InternalError();
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  if (Schema.is(Failure)(error)) return diagnostic(error);
  if (error instanceof Config.ConfigError) return new InvalidConfiguration();
  if (!CliError.isCliError(error)) return new InternalError();
  if (error instanceof CliError.ShowHelp) {
    if (!error.errors.length) return;
    return new InvalidCommand({
      message: error.errors.map((e) => e.message).join("\n"),
    });
  }
  return new InvalidCommand({ message: error.message });
}
