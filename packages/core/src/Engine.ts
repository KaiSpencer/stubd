import { compileTemplate } from "./Template.js";
import { Effect, Equal, HashMap, Option, Ref, Schema as S } from "effect";
import {
  HttpResponse,
  type NamedRule,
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
export type Trace = {
  revision?: number;
  ruleId?: string;
  explanations: string[];
};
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
const compile = (rule: NamedRule, sequence: number) => {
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
    rule,
    method,
    programs: rule.template
      ? [
          rule.behavior.response,
          ...(rule.behavior._tag === "Sequence" ? rule.behavior.next : []),
        ].map((r) => compileTemplate(path, r))
      : undefined,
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
    // Unchanged matchers may share this cursor across a reload.
    responses: Object.freeze(
      rule.behavior._tag === "Sequence"
        ? ([rule.behavior.response, ...rule.behavior.next] as const)
        : ([rule.behavior.response] as const),
    ),
    progress: { cursor: 0 },
  };
};
type Entry = ReturnType<typeof compile>;
const currentResponse = (entry: Entry) =>
  entry.responses[entry.progress.cursor] ?? entry.responses[0];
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
  let sequence = 0,
    revision = 0;
  let title: string | undefined;
  yield* Effect.addFinalizer(() => Ref.set(state, Option.none()));
  const resolve: Resolve = Effect.fnUntraced(function* (
    request: RequestView,
    read?: Effect.Effect<Evidence, BodyUnavailable>,
    trace?: Trace,
  ) {
    const rules = yield* Ref.get(state);
    if (Option.isNone(rules)) return yield* new EngineClosed();
    if (trace) trace.revision = revision;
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
        const program = entry.programs?.[entry.progress.cursor];
        const response = currentResponse(entry);
        if (entry.progress.cursor + 1 < entry.responses.length)
          entry.progress.cursor++;
        if (program) {
          if (program.body && !body) {
            if (!read)
              return yield* new BodyUnavailable({ reason: "unsupported" });
            body = yield* read;
            if (Option.isNone(yield* Ref.get(state)))
              return yield* new EngineClosed();
          }
          const result = yield* program.resolve(path, {
            ...fields,
            ...(body?.json !== undefined ? { json: body.json } : {}),
            ...(program.query
              ? { query: fields.query ?? parseQuery(request.target) }
              : {}),
          });
          if (typeof result === "string") {
            trace?.explanations.push(result);
            return Decision.cases.Respond.make({
              response: new HttpResponse({
                status: 500,
                headers: {},
                body: { _tag: "Empty" },
              }),
            });
          }
          return Decision.cases.Respond.make({ response: result });
        }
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
        if (prev.rule.name) next.rule = { ...rule, name: prev.rule.name };
        next.sequence = prev.sequence;
        next.ruleId = prev.ruleId;
        if (
          prev.rule.template === next.rule.template &&
          prev.rule.name === next.rule.name &&
          prev.priority === next.priority &&
          prev.path === next.path &&
          Equal.equals(prev.responses, next.responses)
        )
          return [
            Option.some({ action: "unchanged" as const, ruleId: prev.ruleId }),
            current,
          ] as const;
      } else sequence++;
      revision++;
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
  const ordered = (rules: Rules) =>
    Array.from(HashMap.values(rules))
      .flat()
      .sort((a, b) => a.sequence - b.sequence);
  const snapshot = Effect.gen(function* () {
    const current = yield* Ref.get(state);
    if (Option.isNone(current)) return yield* new EngineClosed();
    return { revision, title, entries: ordered(current.value) };
  });
  const inspect = Effect.map(snapshot, ({ revision, entries }) => ({
    revision,
    rules: entries.map((entry) => ({
      method: entry.method,
      path: entry.path,
      status: currentResponse(entry).status,
      priority: entry.priority,
      ruleId: entry.ruleId,
      conditions: entry.summary,
      ...(entry.rule.name ? { name: entry.rule.name } : {}),
    })),
  }));
  const definitions = Effect.map(snapshot, ({ entries, title }) => ({
    title,
    rules: entries.map((e) => e.rule),
  }));
  const key = (e: Entry) => JSON.stringify([e.bucket, e.identity]);
  const rebuild = (entries: Entry[]) => {
    const buckets = new Map<string, Entry[]>();
    for (const e of entries) {
      const bucket = buckets.get(e.bucket) ?? [];
      bucket.push(e);
      buckets.set(e.bucket, bucket);
    }
    for (const bucket of buckets.values()) bucket.sort(order);
    return HashMap.fromIterable(buckets);
  };
  // The callback and publication run within one Ref.modify. Detached entries
  // retain their old cursor for requests that are still reading their body.
  const change = <A extends readonly [unknown, Rules?]>(
    f: (entries: Entry[]) => A,
  ) =>
    Effect.flatMap(
      Ref.modify(state, (current) => {
        if (Option.isNone(current))
          return [Option.none<A[0]>(), current] as const;
        const [result, next] = f(ordered(current.value));
        return [
          Option.some<A[0]>(result),
          next ? Option.some(next) : current,
        ] as const;
      }),
      (o) =>
        Option.isSome(o)
          ? Effect.succeed(o.value)
          : Effect.fail(new EngineClosed()),
    );
  const apply = (
    rules: readonly NamedRule[],
    merge: boolean,
    name?: string,
    expected?: number,
  ) =>
    change((entries) => {
      if (expected !== undefined && expected !== revision)
        return ["REVISION_CONFLICT" as const] as const;
      const old = new Map(entries.map((e) => [key(e), e]));
      const result = merge ? new Map(old) : new Map<string, Entry>();
      let created = 0,
        updated = 0,
        unchanged = 0;
      for (const rule of rules) {
        const e = compile(rule, 0),
          id = key(e),
          prev = old.get(id);
        if (prev) {
          e.ruleId = prev.ruleId;
          if (
            Equal.equals(e.responses, prev.responses) &&
            e.path === prev.path &&
            e.rule.template === prev.rule.template
          ) {
            e.progress = prev.progress;
            if (prev.priority === e.priority && prev.rule.name === rule.name)
              unchanged++;
            else updated++;
          } else updated++;
        } else {
          created++;
          e.ruleId = "r" + (sequence + created);
        }
        result.set(id, e);
      }
      const next = Array.from(result.values(), (e, i) => ({
        ...e,
        sequence: i + 1,
      }));
      const names = new Set<string>();
      for (const { rule } of next)
        if (rule.name) {
          if (names.has(rule.name))
            return ["DUPLICATE_ROUTE_NAME" as const] as const;
          names.add(rule.name);
        }
      if (next.length > 1000) return ["FIXTURE_TOO_LARGE" as const] as const;
      const removed = entries.length + created - next.length;
      const nextTitle = merge ? (name ?? title) : name;
      const changed =
        revision === 0 ||
        created ||
        updated ||
        removed ||
        title !== nextTitle ||
        next.some((e, i) => entries[i]?.ruleId !== e.ruleId);
      if (changed) revision++;
      title = nextTitle;
      sequence += created;
      const routes = next.map((e) => ({
        ruleId: e.ruleId,
        ...(e.rule.name ? { name: e.rule.name } : {}),
      }));
      return [
        { revision, routes, created, updated, unchanged, removed },
        rebuild(next),
      ] as const;
    });
  const edit = (
    selector: { ruleId?: string; name?: string },
    remove: boolean,
  ) =>
    change((entries) => {
      let count = 0,
        ruleId = "";
      const next: Entry[] = [];
      for (const e of entries) {
        if (
          (selector.name && selector.name !== e.rule.name) ||
          (selector.ruleId && selector.ruleId !== e.ruleId)
        )
          next.push(e);
        else {
          count++;
          ruleId = e.ruleId;
          if (!remove) next.push({ ...e, progress: { cursor: 0 } });
        }
      }
      if (!count && (selector.name || selector.ruleId))
        return [undefined] as const;
      return [{ count, ruleId, revision: ++revision }, rebuild(next)] as const;
    });
  return {
    register,
    save,
    resolve,
    rules: Effect.map(inspect, (i) => i.rules),
    inspect,
    definitions,
    apply,
    edit,
  };
});
