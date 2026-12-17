import { Schema as S } from "effect";
import { compileTemplate } from "./Template.js";
import { Matcher } from "./Matcher.js";
import { Behavior, bodyIssue, HeaderName } from "./Behavior.js";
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
      (!behavior.response.stream &&
        behavior.response.body._tag === "Empty" &&
        (behavior._tag === "Static" ||
          behavior.next.every((r) => !r.stream && r.body._tag === "Empty"))) ||
      bodyIssue(match.method, behavior.response.status, "behavior"),
  ),
);
export type RuleData = typeof RuleData.Type;
export const Count = S.Int.check(S.isGreaterThanOrEqualTo(0));
const Positive = S.Int.check(S.isGreaterThan(0));
export const Expectation = S.Struct({
  times: S.optionalKey(
    Count.annotate({
      description: "Exact request count. Use zero to forbid a match.",
      examples: [1, 2, 0],
    }),
  ),
  maxRetries: S.optionalKey(
    Count.check(S.isLessThan(Number.MAX_SAFE_INTEGER)).annotate({
      description: "Require one call and at most this many retries.",
    }),
  ),
  after: S.optionalKey(
    S.NonEmptyString.annotate({
      description: "A named route must have matched before this route.",
    }),
  ),
  sameHeaders: S.optionalKey(
    S.NonEmptyArray(HeaderName).annotate({
      description:
        "Require these headers on every match with the same values as the first match.",
    }),
  ),
  sameJson: S.optionalKey(
    S.Boolean.annotate({
      description:
        "Require the same valid JSON body on every match, ignoring object key order.",
    }),
  ),
  backoffMs: S.optionalKey(
    S.NonEmptyArray(Positive).annotate({
      description:
        "Minimum wait after each response is ready. The last value repeats.",
    }),
  ),
  minIntervalMs: S.optionalKey(
    Positive.annotate({
      description:
        "Minimum milliseconds between consecutive matching decisions.",
      examples: [1000],
    }),
  ),
}).check(
  S.makeFilter(
    ({
      times,
      maxRetries,
      minIntervalMs,
      backoffMs,
      sameHeaders,
      sameJson,
    }) => {
      if ((times === undefined) === (maxRetries === undefined))
        return { path: ["times"], issue: "Choose times or maxRetries" };
      return (
        (!minIntervalMs && !backoffMs && !sameHeaders && !sameJson) ||
        (times ?? (maxRetries ?? 0) + 1) >= 2 || {
          path: ["times"],
          issue: "Retry checks require at least two possible calls",
        }
      );
    },
    {
      toJsonSchema: () => ({
        oneOf: [{ required: ["times"] }, { required: ["maxRetries"] }],
        if: {
          anyOf: [
            { required: ["minIntervalMs"] },
            { required: ["backoffMs"] },
            { required: ["sameHeaders"] },
            {
              required: ["sameJson"],
              properties: { sameJson: { const: true } },
            },
          ],
        },
        then: {
          properties: { times: { minimum: 2 }, maxRetries: { minimum: 1 } },
        },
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
