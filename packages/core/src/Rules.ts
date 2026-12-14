import { Schema as S } from "effect";

// Bun fetch collapses leading slashes. Only accept paths that round-trip.
const pathPattern =
  /^(?!.*\/(?:\.|%2[eE]){1,2}(?:\/|$))\/(?!\/)[A-Za-z0-9\-._~!$&'()*+,;=:@%/]*$/;
export const Path = S.String.check(
  S.isPattern(pathPattern, {
    expected:
      "an exact URL path without dot segments or a second leading slash",
    toJsonSchema: () => [{ pattern: pathPattern.source }, true],
  }),
)
  .annotate({
    description:
      "Exact URL path starting with /. Omit query, fragment and dot segments. Percent-encode spaces and Unicode.",
  })
  .pipe(S.brand("Path"));
export type Path = typeof Path.Type;

export const ResponseBody = S.Struct({ text: S.String });
export type ResponseBody = typeof ResponseBody.Type;

// Internal data model. The existing wire and SDK forms compile to this rule.
export const Matcher = S.TaggedUnion({
  Exact: { method: S.Literal("GET"), path: Path },
});
export type Matcher = typeof Matcher.Type;
export const Behavior = S.TaggedUnion({ Text: ResponseBody.fields });
export type Behavior = typeof Behavior.Type;
export const Rule = S.Struct({ match: Matcher, behavior: Behavior });
export type Rule = typeof Rule.Type;

export const exactGet = (path: Path, text: string) =>
  Rule.make({
    match: Matcher.cases.Exact.make({ method: "GET", path }),
    behavior: Behavior.cases.Text.make({ text }),
  });
export const Change = S.Literals(["created", "updated", "unchanged"]);
export type Change = typeof Change.Type;
