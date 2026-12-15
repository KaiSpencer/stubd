import { Schema as S } from "effect";
import { compileTemplate } from "./Template.js";
import { Matcher } from "./Matcher.js";
import { Behavior, bodyIssue } from "./Behavior.js";
export * from "./Matcher.js";
export * from "./Behavior.js";
export * from "./Decision.js";

// Transport-independent data consumed by the interpreter.
export const RuleData = S.Struct({
  match: Matcher,
  behavior: Behavior,
  template: S.optionalKey(S.Boolean),
}).check(
  S.makeFilter((r) => {
    if (!r.template) return true;
    for (const response of [
      r.behavior.response,
      ...(r.behavior._tag === "Sequence" ? r.behavior.next : []),
    ]) {
      const issue = compileTemplate(r.match.path, response)?.issue;
      if (issue) return { path: ["template"], issue };
    }
    return true;
  }),
  S.makeFilter(
    ({ match, behavior }) =>
      match.method !== "HEAD" ||
      (behavior.response.body._tag === "Empty" &&
        (behavior._tag === "Static" ||
          behavior.next.every((r) => r.body._tag === "Empty"))) ||
      bodyIssue(match.method, behavior.response.status, "behavior"),
  ),
);
export type RuleData = typeof RuleData.Type;
export const Expectation = S.Struct({
  times: S.Int.check(S.isGreaterThanOrEqualTo(0)).annotate({
    description: "Exact request count. Use zero to forbid a match.",
    examples: [1, 2, 0],
  }),
  minIntervalMs: S.optionalKey(
    S.Int.check(S.isGreaterThan(0)).annotate({
      description:
        "Minimum milliseconds between consecutive matches of this route. Requires times of at least 2.",
      examples: [1000],
    }),
  ),
}).check(
  S.makeFilter(
    ({ times, minIntervalMs }) =>
      minIntervalMs === undefined ||
      times >= 2 || {
        path: ["times"],
        issue: "Expected at least 2 with minIntervalMs",
      },
    {
      toJsonSchema: () => ({
        if: { required: ["minIntervalMs"] },
        then: { properties: { times: { minimum: 2 } } },
      }),
    },
  ),
);
export type NamedRule = RuleData & {
  readonly name?: string;
  readonly expect?: typeof Expectation.Type;
};
export const Change = S.Literals(["created", "updated", "unchanged"]);
export type Change = typeof Change.Type;
