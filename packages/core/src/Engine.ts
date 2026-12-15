import { type CompiledMatcher, compileMatcher } from "./CompiledMatcher.js";
import { candidates, order } from "./Precedence.js";
import { responseSteps } from "./ResponseSteps.js";
import { Effect, Equal, HashMap, Option, Ref, Schema as S } from "effect";
import {
  type Change,
  type RuleData,
  Decision,
  parseQuery,
  checkFields,
  checkBody,
  needsJson,
  isJsonType,
  type Evidence,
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
export const maxExplanations = 5;
export type Trace = { ruleId?: string; explanations: string[] };
export type Resolve = (
  request: RequestView,
  read?: Effect.Effect<Evidence, BodyUnavailable>,
  trace?: Trace,
) => Effect.Effect<Decision, EngineClosed | BodyUnavailable>;
const unmatched = Object.freeze(Decision.cases.Unmatched.make({}));
type Entry = CompiledMatcher & {
  readonly sequence: number;
  readonly ruleId: string;
  readonly steps: ReturnType<typeof responseSteps>;
};
type Rules = HashMap.HashMap<string, readonly Entry[]>;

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
        const response = entry.steps.reserve();
        return Object.freeze(Decision.cases.Respond.make({ response }));
      }
      if (trace && trace.explanations.length < maxExplanations)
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
      const matcher = compileMatcher(rule.match);
      const bucket = Option.getOrElse(
        HashMap.get(current.value, matcher.bucket),
        () => [],
      );
      const prev = bucket.find((r) => r.identity === matcher.identity);
      const steps = responseSteps(rule.behavior);
      if (
        prev &&
        prev.priority === matcher.priority &&
        prev.path === matcher.path &&
        Equal.equals(prev.steps.responses, steps.responses)
      )
        return [
          Option.some({ action: "unchanged" as const, ruleId: prev.ruleId }),
          current,
        ] as const;

      const rank = prev?.sequence ?? ++sequence;
      const next: Entry = {
        ...matcher,
        steps,
        sequence: rank,
        ruleId: "r" + rank,
      };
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
        status: entry.steps.peek().status,
        priority: entry.priority,
        ruleId: entry.ruleId,
        conditions: entry.summary,
      }));
  });
  return { register, save, resolve, rules };
});
