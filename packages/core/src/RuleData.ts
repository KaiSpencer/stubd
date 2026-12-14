import { Schema as S } from "effect";
import { Matcher } from "./Matcher.js";
import { Behavior } from "./Behavior.js";
export * from "./Matcher.js";
export * from "./Behavior.js";
export * from "./Decision.js";

// Transport-independent data consumed by the interpreter.
export const RuleData = S.Struct({ match: Matcher, behavior: Behavior });
export type RuleData = typeof RuleData.Type;
export const Change = S.Literals(["created", "updated", "unchanged"]);
export type Change = typeof Change.Type;
