import type { Schema as S } from "effect";
import {
  type Conditions,
  type Matcher,
  normalize,
  parameter,
  label,
} from "./RuleData.js";

function leaves(value: S.Json): number {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return 1;
  return Math.max(
    1,
    Object.values(value).reduce<number>((n, v) => n + leaves(v), 0),
  );
}
function weight(o: Conditions) {
  return (
    Object.values(o.query ?? {}).reduce(
      (n, v) => n + (typeof v === "string" ? 1 : v.length),
      0,
    ) +
    Object.keys(o.headers ?? {}).length +
    (o.json !== undefined
      ? leaves(o.json)
      : o.jsonExact !== undefined
        ? leaves(o.jsonExact)
        : 0)
  );
}
function bodySummary(o: Conditions) {
  const kind = o.json !== undefined ? "json" : "jsonExact";
  const value = o[kind];
  if (value === undefined) return [];
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return [kind];
  const keys = Object.keys(value);
  return keys.length ? keys.map((key) => kind + "." + label(key)) : [kind];
}
export const compileMatcher = (match: Matcher) => {
  const { method, path } = match;
  const { priority = 0, ...conditions } = normalize(match.options ?? {});
  const parts = path.split("/");
  const params = parts.filter(parameter).length;
  // Parameter names are labels. Use null so a literal colon stays distinct.
  const shape = parts.map((p) => (parameter(p) ? null : p));
  const identity = JSON.stringify([shape, conditions]);
  const bucket = method + (params ? " template " + parts.length : " " + path);
  const summary = [
    ...Object.keys(conditions.query ?? {}).map((k) => "query." + label(k)),
    ...Object.keys(conditions.headers ?? {}).map((k) => "header." + k),
    ...(conditions.state ? ["state"] : []),
    ...bodySummary(conditions),
  ];
  return {
    method,
    path,
    identity,
    bucket,
    params,
    conditions,
    summary: Object.freeze(summary),
    priority,
    score: weight(conditions) + Number(!!conditions.state),
  };
};
export type CompiledMatcher = ReturnType<typeof compileMatcher>;
