import { Schema as S } from "effect";
import { StateName, HeaderName, HeaderValue, namePattern } from "./Behavior.js";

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
      "URL path with optional :name segments starting with /. Omit query, fragment and dot segments. Percent-encode spaces and Unicode.",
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

export const RuleId = S.String.check(
  S.isPattern(/^r[1-9][0-9]*$/, {
    toJsonSchema: () => [{ pattern: "^r[1-9][0-9]*$" }, true],
  }),
);
const Query = S.Record(
  S.String,
  S.Union([S.String, S.Array(S.String).check(S.isMinLength(1))]),
);
export const RequestHeaders = S.Record(S.String, HeaderValue).check(
  S.makeFilter(
    (h) => {
      const names = Object.keys(h);
      return (
        names.every(S.is(HeaderName)) &&
        new Set(names.map((k) => k.toLowerCase())).size === names.length
      );
    },
    {
      toJsonSchema: () => ({
        propertyNames: { pattern: namePattern },
      }),
    },
  ),
);
export const Conditions = S.Struct({
  query: S.optionalKey(
    Query.annotate({
      description: "Required query values. Use an array for repeated keys.",
      examples: [{ page: "2" }],
    }),
  ),
  headers: S.optionalKey(
    RequestHeaders.annotate({
      description: "Required headers. Names are case-insensitive.",
      examples: [{ "x-attempt": "1" }],
    }),
  ),
  json: S.optionalKey(
    S.Json.annotate({
      description:
        "Match these JSON fields. Extra object fields are allowed. Arrays must match exactly.",
      examples: [{ amount: 5 }],
    }),
  ),
  jsonExact: S.optionalKey(
    S.Json.annotate({
      description: "Match the whole JSON body with no extra fields.",
      examples: [{ amount: 5 }],
    }),
  ),
});
export type Conditions = typeof Conditions.Type;
export const validConditions = S.makeFilter(
  (o: Conditions) =>
    o.json === undefined ||
    o.jsonExact === undefined || {
      path: ["jsonExact"],
      issue: "INVALID_FIELD",
    },
  { toJsonSchema: () => ({ not: { required: ["json", "jsonExact"] } }) },
);
export const MatchOptions = S.Struct({
  ...Conditions.fields,
  state: S.optionalKey(StateName),
  priority: S.optionalKey(S.Int),
}).check(validConditions);
export type MatchOptions = typeof MatchOptions.Type;
export const Matcher = S.TaggedUnion({
  Exact: { method: Method, path: Path, options: S.optionalKey(MatchOptions) },
});
export type Matcher = typeof Matcher.Type;

const jsonArray: (v: S.Json) => v is S.JsonArray = Array.isArray;
const sorted = <A>(values: Readonly<Record<string, A>>) =>
  Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
function canonical(value: S.Json): S.Json {
  if (value === null || typeof value !== "object") return value;
  if (jsonArray(value)) return Object.freeze(value.map(canonical));
  return Object.freeze(
    Object.fromEntries(sorted(value).map(([k, v]) => [k, canonical(v)])),
  );
}
export const normalize = (o: MatchOptions): MatchOptions => {
  const headers = Object.fromEntries(
    Object.entries(o.headers ?? {}).map(([k, v]) => [
      k.toLowerCase(),
      v.trim(),
    ]),
  );
  const query = sorted(o.query ?? {}).map(
    ([k, v]) =>
      [k, Object.freeze(typeof v === "string" ? [v] : [...v].sort())] as const,
  );
  return Object.freeze({
    ...(query.length
      ? { query: Object.freeze(Object.fromEntries(query)) }
      : {}),
    ...(Object.keys(headers).length
      ? { headers: Object.freeze(Object.fromEntries(sorted(headers))) }
      : {}),
    ...(o.json !== undefined ? { json: canonical(o.json) } : {}),
    ...(o.jsonExact !== undefined ? { jsonExact: canonical(o.jsonExact) } : {}),
    ...(o.state ? { state: o.state } : {}),
    ...(o.priority ? { priority: o.priority } : {}),
  });
};
export const parameter = (segment: string) =>
  /^:[A-Za-z_][A-Za-z0-9_]*$/.test(segment);
export const pathMatches = (pattern: string, path: string) => {
  if (pattern === path) return true;
  if (!pattern.includes("/:")) return false;
  const parts = pattern.split("/"),
    actual = path.split("/");
  return (
    parts.length === actual.length &&
    parts.every((p, i) => (parameter(p) ? !!actual[i] : p === actual[i]))
  );
};

export type Pairs = readonly (readonly [string, string])[];
function decoded(raw: string) {
  try {
    return decodeURIComponent(raw.replaceAll("+", " "));
  } catch {
    return raw;
  }
}
export const parseQuery = (target: string): Pairs => {
  const start = target.indexOf("?");
  if (start < 0) return [];
  return target
    .slice(start + 1)
    .split("&")
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf("=");
      return Object.freeze([
        decoded(i < 0 ? pair : pair.slice(0, i)),
        decoded(i < 0 ? "" : pair.slice(i + 1)),
      ] as const);
    });
};
export const isJsonType = (type: string | undefined) =>
  /^[^/\s]+\/(?:[^;\s]+\+)?json\s*(?:;|$)/i.test(type ?? "");
export const needsJson = (o: Conditions) =>
  o.json !== undefined || o.jsonExact !== undefined;
export type Evidence = {
  readonly query?: Pairs;
  readonly headers: Readonly<Record<string, string>>;
  readonly headersTruncated?: boolean;
  readonly redacted?: readonly string[];
  readonly json?: S.Json;
  readonly bodyKnown?: boolean;
};
export const label = (key: string) =>
  key.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 48);
export const checkFields = (o: Conditions, e: Evidence) => {
  let unknown = false;
  for (const [k, v] of Object.entries(o.query ?? {})) {
    if (!e.query) {
      unknown = true;
      continue;
    }
    const available = e.query
      .filter(([name]) => name === k)
      .map(([, value]) => value);
    if (!available.length) return "Missing query " + label(k);
    for (const item of typeof v === "string" ? [v] : v) {
      const i = available.indexOf(item);
      if (i < 0) return "Query mismatch: " + label(k);
      available.splice(i, 1);
    }
  }
  for (const [k, v] of Object.entries(o.headers ?? {})) {
    if (
      e.redacted?.includes(k) ||
      (!Object.hasOwn(e.headers, k) && e.headersTruncated)
    ) {
      unknown = true;
      continue;
    }
    if (!Object.hasOwn(e.headers, k)) return "Missing header " + label(k);
    if (e.headers[k]?.trim() !== v) return "Header mismatch: " + label(k);
  }
  return unknown ? "unknown" : undefined;
};
function difference(
  want: S.Json,
  got: S.Json,
  exact: boolean,
  path: string,
): string | undefined {
  if (want === got) return;
  if (jsonArray(want)) {
    if (!jsonArray(got) || want.length !== got.length)
      return "JSON array mismatch: " + path;
    for (const [i, item] of want.entries()) {
      const issue = difference(
        item,
        got[i] ?? null,
        true,
        path + "[" + i + "]",
      );
      if (issue) return issue;
    }
    return;
  }
  if (
    want === null ||
    typeof want !== "object" ||
    got === null ||
    typeof got !== "object" ||
    jsonArray(got)
  )
    return "JSON mismatch: " + path;
  for (const [key, value] of Object.entries(want)) {
    const next = (path + "." + label(key)).slice(0, 96);
    if (!Object.hasOwn(got, key)) return "Missing JSON field " + next;
    const issue = difference(value, got[key] ?? null, exact, next);
    if (issue) return issue;
  }
  if (exact && Object.keys(want).length !== Object.keys(got).length)
    return "Extra JSON fields at " + path;
  return;
}
export const checkBody = (o: Conditions, e: Evidence) => {
  const expected = o.jsonExact === undefined ? o.json : o.jsonExact;
  if (expected === undefined) return;
  if (!e.bodyKnown) return "unknown";
  if (e.json === undefined) return "Expected a JSON body";
  return difference(expected, e.json, o.jsonExact !== undefined, "$");
};
