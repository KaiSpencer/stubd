import { Schema as S } from "effect";
import { Matcher } from "./Matcher.js";
import { Behavior, bodyIssue } from "./Behavior.js";
export * from "./Matcher.js";
export * from "./Behavior.js";
export * from "./Decision.js";

// Transport-independent data consumed by the interpreter.
export const RuleData = S.Struct({ match: Matcher, behavior: Behavior }).check(
  S.makeFilter(
    ({ match, behavior: { response } }) =>
      response.body._tag === "Empty" ||
      bodyIssue(match.method, response.status, "behavior"),
  ),
);
export type RuleData = typeof RuleData.Type;
export const Change = S.Literals(["created", "updated", "unchanged"]);
export type Change = typeof Change.Type;
