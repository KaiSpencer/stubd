import { renderReport } from "./RunReport";
import { Cause, Console, Effect, Option } from "effect";
import { CliError } from "effect/cli";
import type { Registration, Disposal, inspections } from "@stubd/core";
import type { classify } from "./Failures";

type InspectionResult =
  (typeof inspections)[keyof typeof inspections]["success"]["Type"];

export const printJson = (value: unknown) => Console.log(JSON.stringify(value));

export function print(
  result: Registration | Disposal | InspectionResult,
  format: string,
) {
  if (format === "json") return printJson(result);
  switch (result._tag) {
    case "Registered":
      return Console.log(result.action + " " + result.url);
    case "Disposed":
      return Console.log(result.action + " :" + result.port);
    case "Listeners":
      return Console.log(
        result.ports.map((p) => ":" + p).join("\n") || "No listeners",
      );
    case "Rules":
      return Console.log(
        result.rules
          .map((r) =>
            [
              r.ruleId,
              ...(r.name ? [r.name] : []),
              r.method,
              r.path,
              "→",
              r.status || "disconnect",
              "priority",
              r.priority,
              r.conditions.join(", ") || "default",
            ].join(" "),
          )
          .join("\n") || "No rules",
      );
    case "RunReport":
      return Console.log(renderReport(result) || "No checks configured");
    case "Verified":
      return Console.log("Verified", result.count, "requests");
    case "Cleared":
      return Console.log("Cleared", result.count, "requests");
    case "Capturing":
      return Console.log("Body capture", result.enabled ? "on" : "off");
    case "History":
    case "Observed":
      return Console.log(JSON.stringify(result, null, 2));
  }
}

export const printFailure = Effect.fnUntraced(function* (
  error: NonNullable<ReturnType<typeof classify>>,
  cause: Cause.Cause<unknown>,
  json: boolean,
) {
  if (json) yield* printJson(error);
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
});
