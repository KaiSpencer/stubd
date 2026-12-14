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

// The rule is portable. Its owner selects the target before resolving a request.
export const GetRule = S.TaggedStruct("Get", {
  path: Path,
  ...ResponseBody.fields,
});
export type GetRule = typeof GetRule.Type;
export const Change = S.Literals(["created", "updated", "unchanged"]);
export type Change = typeof Change.Type;
