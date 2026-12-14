import { Effect, Equal, HashMap, Option, Ref, Schema as S } from "effect";
import {
  type Change,
  type RuleData,
  Decision,
  normalize,
  parameter,
  label,
  pathMatches,
  parseQuery,
  checkFields,
  checkBody,
  needsJson,
  isJsonType,
  type Evidence,
  type Conditions,
} from "./RuleData.js";
export * from "./RuleData.js";
export const RequestView = S.Struct({
  method: S.String,
  target: S.String,
  headers: S.optionalKey(S.Record(S.String, S.String)),
});
export type RequestView = typeof RequestView.Type;
export class EngineClosed extends S.TaggedError<EngineClosed>()(
  "EngineClosed",
  {},
) {}
export class BodyUnavailable extends S.TaggedError<BodyUnavailable>()(
  "BodyUnavailable",
  {
    reason: S.Literals(["unsupported", "too-large", "timeout", "unavailable"]),
  },
) {}
export type Trace = { ruleId?: string; explanations: string[] };
export type Resolve = (
  request: RequestView,
  read?: Effect.Effect<Evidence, BodyUnavailable>,
  trace?: Trace,
) => Effect.Effect<Decision, EngineClosed | BodyUnavailable>;
const unmatched = Object.freeze(Decision.cases.Unmatched.make({}));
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
const compile = (rule: RuleData, sequence: number) => {
  const { method, path } = rule.match;
  const { priority = 0, ...conditions } = normalize(rule.match.options ?? {});
  const parts = path.split("/");
  const params = parts.filter(parameter).length;
  // Parameter names are labels. Use null so a literal colon stays distinct.
  const shape = parts.map((p) => (parameter(p) ? null : p));
  const identity = JSON.stringify([shape, conditions]);
  const bucket = method + (params ? " template " + parts.length : " " + path);
  const summary = [
    ...Object.keys(conditions.query ?? {}).map((k) => "query." + label(k)),
    ...Object.keys(conditions.headers ?? {}).map((k) => "header." + k),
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
    score: weight(conditions),
    sequence,
    ruleId: "r" + sequence,
    // Each compiled matcher owns its own progress. Replacements get a fresh cursor.
    responses: Object.freeze(
      rule.behavior._tag === "Sequence"
        ? ([rule.behavior.response, ...rule.behavior.next] as const)
        : ([rule.behavior.response] as const),
    ),
    cursor: 0,
  };
};
type Entry = ReturnType<typeof compile>;
const currentResponse = (entry: Entry) =>
  entry.responses[entry.cursor] ?? entry.responses[0];
type Rules = HashMap.HashMap<string, readonly Entry[]>;
const order = (a: Entry, b: Entry) =>
  b.priority - a.priority ||
  a.params - b.params ||
  b.score - a.score ||
  Number(b.conditions.jsonExact !== undefined) -
    Number(a.conditions.jsonExact !== undefined) ||
  b.sequence - a.sequence;
const candidates = (rules: Rules, method: string, path: string) => {
  const exact = Option.getOrElse(
    HashMap.get(rules, method + " " + path),
    () => [],
  );
  const patterns = HashMap.get(
    rules,
    method + " template " + path.split("/").length,
  );
  if (Option.isNone(patterns)) return exact;
  // Both buckets are already ordered. Merge without re-sorting on every hit.
  const result: Entry[] = [];
  let index = 0;
  for (const pattern of patterns.value) {
    if (!pathMatches(pattern.path, path)) continue;
    let literal = exact[index];
    while (literal && order(literal, pattern) < 0) {
      result.push(literal);
      literal = exact[++index];
    }
    result.push(pattern);
  }
  return result.concat(exact.slice(index));
};
export const make = Effect.gen(function* () {
  const state = yield* Ref.make(Option.some<Rules>(HashMap.empty()));
  let sequence = 0;
  yield* Effect.addFinalizer(() => Ref.set(state, Option.none()));
  const resolve: Resolve = Effect.fnUntraced(function* (
    request: RequestView,
    read?: Effect.Effect<Evidence, BodyUnavailable>,
    trace?: Trace,
  ) {
    const rules = yield* Ref.get(state);
    if (Option.isNone(rules)) return yield* new EngineClosed();
    const path = request.target.split("?", 1)[0] ?? "";
    const entries = candidates(rules.value, request.method, path);
    const headers = request.headers ?? {};
    let fields: Evidence = { headers };
    let body: Evidence | undefined;
    for (const entry of entries) {
      const o = entry.conditions;
      if (o.query && !fields.query)
        fields = { headers, query: parseQuery(request.target) };
      let issue = entry.score ? checkFields(o, fields) : undefined;
      if (!issue && needsJson(o)) {
        if (!isJsonType(headers["content-type"]))
          issue = "Expected JSON content type";
        else {
          if (!read)
            return yield* new BodyUnavailable({ reason: "unsupported" });
          if (!body) {
            body = yield* read;
            if (Option.isNone(yield* Ref.get(state)))
              return yield* new EngineClosed();
          }
          if (!body.bodyKnown)
            return yield* new BodyUnavailable({ reason: "unavailable" });
          issue = checkBody(o, body);
        }
      }
      if (!issue) {
        if (trace) trace.ruleId = entry.ruleId;
        // Reserve the winning step synchronously after any lazy body read.
        const response = currentResponse(entry);
        if (entry.cursor + 1 < entry.responses.length) entry.cursor++;
        return Object.freeze(Decision.cases.Respond.make({ response }));
      }
      if (trace && trace.explanations.length < 5)
        trace.explanations.push(entry.ruleId + " " + issue);
    }
    if (trace && !entries.length)
      trace.explanations.push("No rule for this method and path");
    return unmatched;
  });
  const save = Effect.fnUntraced(function* (rule: RuleData) {
    const result = yield* Ref.modify(state, (current) => {
      if (Option.isNone(current))
        return [
          Option.none<{ action: Change; ruleId: string }>(),
          current,
        ] as const;
      const next = compile(rule, sequence + 1);
      const bucket = Option.getOrElse(
        HashMap.get(current.value, next.bucket),
        () => [],
      );
      const prev = bucket.find((r) => r.identity === next.identity);
      if (prev) {
        next.sequence = prev.sequence;
        next.ruleId = prev.ruleId;
        if (
          prev.priority === next.priority &&
          prev.path === next.path &&
          Equal.equals(prev.responses, next.responses)
        )
          return [
            Option.some({ action: "unchanged" as const, ruleId: prev.ruleId }),
            current,
          ] as const;
      } else sequence++;
      const entries = [...bucket.filter((r) => r !== prev), next].sort(order);
      return [
        Option.some({
          action: prev ? ("updated" as const) : ("created" as const),
          ruleId: next.ruleId,
        }),
        Option.some(HashMap.set(current.value, next.bucket, entries)),
      ] as const;
    });
    if (Option.isNone(result)) return yield* new EngineClosed();
    return result.value;
  });
  const register = (rule: RuleData) => Effect.map(save(rule), (r) => r.action);
  const rules = Effect.gen(function* () {
    const current = yield* Ref.get(state);
    if (Option.isNone(current)) return yield* new EngineClosed();
    return Array.from(HashMap.values(current.value))
      .flat()
      .sort((a, b) => a.sequence - b.sequence)
      .map((entry) => ({
        method: entry.method,
        path: entry.path,
        status: currentResponse(entry).status,
        priority: entry.priority,
        ruleId: entry.ruleId,
        conditions: entry.summary,
      }));
  });
  return { register, save, resolve, rules };
});
