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

export const methods = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
] as const;
export const Method = S.Literals(methods);
export type Method = typeof Method.Type;
export const Matcher = S.TaggedUnion({
  Exact: { method: Method, path: Path },
});
export type Matcher = typeof Matcher.Type;
