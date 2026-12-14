import { Schema as S } from "effect";
import { Matcher } from "./Matcher.js";
import { Behavior, allowsBody } from "./Behavior.js";
export * from "./Matcher.js";
export * from "./Behavior.js";
export * from "./Decision.js";

// Transport-independent data consumed by the interpreter.
export const RuleData = S.Struct({ match: Matcher, behavior: Behavior }).check(
  S.makeFilter(
    ({ match, behavior }) =>
      behavior.body === null ||
      (match.method !== "HEAD" && allowsBody(behavior.status)),
    { expected: "an empty response for HEAD, 204, 205 or 304" },
  ),
);
export type RuleData = typeof RuleData.Type;
export const Change = S.Literals(["created", "updated", "unchanged"]);
export type Change = typeof Change.Type;
