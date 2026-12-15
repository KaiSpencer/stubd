import { Effect, Schema as S } from "effect";
import { type FixtureData, decodeFixture } from "./Fixture.js";
import { invalidField, invalid } from "./Errors.js";
import { methods, parameter } from "./Matcher.js";
import { bodyless } from "./Behavior.js";
import { compileMatcher } from "./CompiledMatcher.js";
import { order } from "./Precedence.js";

export const OpenApi = S.StructWithRest(
  S.Struct({
    openapi: S.String.check(
      S.isPattern(/^3\.\d+\.\d+$/, {
        toJsonSchema: () => [{ pattern: "^3\\.\\d+\\.\\d+$" }, true],
      }),
    ),
    paths: S.Record(S.String, S.Record(S.String, S.Json)),
  }),
  [S.Record(S.String, S.Json)],
);
type Json = S.Json;
const object = (v: Json | undefined): S.JsonObject | undefined =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as S.JsonObject)
    : undefined;

// Only resolve local object pointers. Never fetch URLs or open files.
function exampleReader(root: Json) {
  const resolve = (value: Json | undefined) => {
    let current = object(value);
    const seen = new Set<string>();
    while (typeof current?.["$ref"] === "string") {
      const ref: string = current["$ref"];
      if (!ref.startsWith("#/") || seen.has(ref) || seen.size >= 32) return;
      seen.add(ref);
      current = object(root);
      for (const part of ref.slice(2).split("/")) {
        const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
        current =
          current && Object.hasOwn(current, key)
            ? object(current[key])
            : undefined;
      }
    }
    return current;
  };
  function sample(value: Json | undefined): Json | undefined {
    const node = resolve(value);
    if (!node) return;
    if (Object.hasOwn(node, "example")) return node["example"];
    const examples = object(node["examples"]);
    if (examples) {
      const first = resolve(Object.values(examples)[0]);
      if (first && Object.hasOwn(first, "value")) return first["value"];
    }
    const schema = resolve(node["schema"]);
    if (!schema) return;
    for (const key of ["example", "default", "const"])
      if (Object.hasOwn(schema, key)) return schema[key];
    for (const key of ["examples", "enum"]) {
      const values = schema[key];
      if (Array.isArray(values) && values.length)
        return (values as S.JsonArray)[0];
    }
    return;
  }
  return { resolve, sample };
}
export const importOpenApi = Effect.fn("Fixture.importOpenApi")(function* (
  raw: unknown,
) {
  const doc = yield* S.decodeUnknownEffect(OpenApi)(raw).pipe(
    Effect.mapError(invalid),
  );
  const { resolve, sample } = exampleReader(doc);
  const routes = [];
  for (const [pattern, item] of Object.entries(doc.paths)) {
    if (!pattern.startsWith("/")) continue;
    if (
      pattern
        .split("/")
        .some(
          (segment) => /[{}]/.test(segment) && !/^\{[^{}]+\}$/.test(segment),
        )
    )
      return yield* invalidField("INVALID_FIELD", "paths");
    const path = pattern.replace(
      /\{([^{}]+)\}/g,
      (_, name: string) =>
        ":" + name.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(?=\d)/, "_"),
    );
    for (const method of methods) {
      const operation = object(item[method.toLowerCase()]);
      if (!operation) continue;
      const responses = object(operation["responses"]);
      if (!responses) return yield* invalidField("INVALID_FIELD", "responses");
      const codes = Object.keys(responses)
        .filter((code) => /^[2-5]\d\d$/.test(code))
        .sort();
      const code =
        codes.find((k) => k.startsWith("2")) ??
        (responses["2XX"] ? "2XX" : (codes[0] ?? "default"));
      const response = resolve(responses[code]);
      if (!response) return yield* invalidField("INVALID_FIELD", "responses");
      const status = Number(code) || 200;
      const content = object(response["content"]) ?? {};
      const media =
        Object.keys(content).find(
          (k) => k === "application/json" || k.endsWith("+json"),
        ) ?? "text/plain";
      const value = sample(content[media]);
      const body =
        value === undefined || method === "HEAD" || bodyless.includes(status)
          ? {}
          : media === "text/plain"
            ? { text: value }
            : { json: value, headers: { "content-type": media } };
      routes.push({
        method,
        path,
        template: false,
        response: { status, ...body },
      });
    }
  }
  if (!routes.length) return yield* invalidField("INVALID_FIELD", "paths");
  return yield* decodeFixture({ version: 1, routes });
});
export const LintReport = S.TaggedStruct("LintReport", {
  issues: S.Array(
    S.Struct({
      index: S.Int,
      code: S.Literals([
        "SHADOWED",
        "UNREACHABLE_STATE",
        "IMPOSSIBLE_ORDER",
        "UNUSED_BACKOFF",
      ]),
      related: S.optionalKey(S.Int),
    }),
  ),
});
export function lintFixture(fixture: FixtureData) {
  const issues: Array<(typeof LintReport.Type)["issues"][number]> = [];
  const { routes } = fixture;
  const entries = routes.map(({ method, path, match, priority }, sequence) => ({
    ...compileMatcher({
      _tag: "Exact",
      method,
      path,
      options: { ...match, ...(priority === undefined ? {} : { priority }) },
    }),
    sequence,
    parts: path.split("/"),
  }));
  const states = new Set(["initial"]);
  const shadowed = new Set<number>();
  for (const entry of entries) {
    const winner = entries.find(
      (other) =>
        other.method === entry.method &&
        order(other, entry) < 0 &&
        other.parts.length === entry.parts.length &&
        other.parts.every(
          (v, i) => v === entry.parts[i] || (parameter(v) && !!entry.parts[i]),
        ) &&
        Object.entries(other.conditions).every(
          ([key, v]) =>
            JSON.stringify(v) ===
            JSON.stringify(
              Object.entries(entry.conditions).find(([k]) => k === key)?.[1],
            ),
        ),
    );
    if (winner) {
      issues.push({
        index: entry.sequence,
        code: "SHADOWED",
        related: winner.sequence,
      });
      shadowed.add(entry.sequence);
    }
  }
  let count = 0;
  while (count !== states.size) {
    count = states.size;
    for (const [i, route] of routes.entries()) {
      if (
        shadowed.has(i) ||
        (route.match?.state && !states.has(route.match.state))
      )
        continue;
      for (const step of [route.response, ...(route.response.next ?? [])])
        if (step.setState) states.add(step.setState);
    }
  }
  const named = new Map(routes.map((r, i) => [r.name, i]));
  for (const [index, route] of routes.entries()) {
    if (route.match?.state && !states.has(route.match.state))
      issues.push({ index, code: "UNREACHABLE_STATE" });
    const e = route.expect;
    if (!e) continue;
    if (
      e.backoffMs &&
      e.backoffMs.length > (e.maxRetries ?? (e.times ?? 1) - 1)
    )
      issues.push({ index, code: "UNUSED_BACKOFF" });
    const seen = new Set<number>([index]);
    let after = e.after;
    while (after) {
      const i = named.get(after);
      if (i === undefined || seen.has(i) || routes[i]?.expect?.times === 0) {
        issues.push({
          index,
          code: "IMPOSSIBLE_ORDER",
          ...(i === undefined ? {} : { related: i }),
        });
        break;
      }
      seen.add(i);
      after = routes[i]?.expect?.after;
    }
  }
  return LintReport.make({ issues });
}
