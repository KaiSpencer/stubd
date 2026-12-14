// This subpath deliberately has no dependency on the listener or RPC model.
import { Effect, Equal, HashMap, Option, Ref, Schema as S } from "effect";
import { Matcher, type Change, type RuleData, Decision } from "./RuleData.js";
export * from "./RuleData.js";

// The adapter selects one target (e.g. listener or origin) and supplies its
// origin-form request target. Don't decode escapes or normalize trailing slashes.
export const RequestView = S.Struct({ method: S.String, target: S.String });
export type RequestView = typeof RequestView.Type;
export class EngineClosed extends S.TaggedError<EngineClosed>()(
  "EngineClosed",
  {},
) {}

// A consumer that serves requests needs no write access to the rules.
export type Resolve = (
  request: RequestView,
) => Effect.Effect<Decision, EngineClosed>;
// Keep the shared miss immutable for untyped adapters.
const unmatched = Object.freeze(Decision.cases.Unmatched.make({}));
// Index only the fields relevant to exact matching. Behavior is independent
// of the request key and can be replaced without changing precedence.
const key = (method: string, path: string) => method + " " + path;
const index = Matcher.match({ Exact: ({ method, path }) => key(method, path) });
type Entry = RuleData & { readonly cursor: number };
type Rules = HashMap.HashMap<string, Entry>;
const currentResponse = ({ behavior, cursor }: Entry) =>
  behavior._tag === "Sequence" && cursor > 0
    ? (behavior.next[cursor - 1] ?? behavior.response)
    : behavior.response;

const decide = (
  rules: Rules,
  request: RequestView,
): readonly [Decision, Rules] => {
  const [path = ""] = request.target.split("?", 1);
  const id = key(request.method, path);
  const found = HashMap.get(rules, id);
  if (Option.isNone(found)) return [unmatched, rules];
  const entry = found.value;
  const response = currentResponse(entry);
  const advance =
    entry.behavior._tag === "Sequence" &&
    entry.cursor < entry.behavior.next.length;
  return [
    Object.freeze(Decision.cases.Respond.make({ response })),
    advance
      ? HashMap.set(rules, id, { ...entry, cursor: entry.cursor + 1 })
      : rules,
  ];
};

const put = (rules: Rules, rule: RuleData): readonly [Change, Rules] => {
  const id = index(rule.match);
  const previous = HashMap.get(rules, id);
  const next =
    rule.behavior._tag === "Static"
      ? Object.freeze({ ...rule.behavior })
      : Object.freeze({
          ...rule.behavior,
          next: Object.freeze([...rule.behavior.next] as const),
        });
  if (Option.isSome(previous) && Equal.equals(previous.value.behavior, next))
    return ["unchanged", rules];
  return [
    Option.isNone(previous) ? "created" : "updated",
    HashMap.set(rules, id, {
      match: Object.freeze({ ...rule.match }),
      behavior: next,
      cursor: 0,
    }),
  ];
};

// Each binding owns an independent scope. A closed binding is a failure,
// never a miss that an adapter might forward upstream.
export const make = Effect.gen(function* () {
  const state = yield* Ref.make(Option.some(HashMap.empty<string, Entry>()));
  yield* Effect.addFinalizer(() => Ref.set(state, Option.none()));
  const resolve: Resolve = Effect.fnUntraced(function* (request: RequestView) {
    // Reserve a step before any adapter work, even if the client disconnects.
    const decision = yield* Ref.modify(state, (rules) => {
      if (Option.isNone(rules))
        return [Option.none<Decision>(), rules] as const;
      const [result, next] = decide(rules.value, request);
      return [
        Option.some(result),
        next === rules.value ? rules : Option.some(next),
      ] as const;
    });
    if (Option.isNone(decision)) return yield* new EngineClosed();
    return decision.value;
  });
  const register = Effect.fnUntraced(function* (rule: RuleData) {
    const action = yield* Ref.modify(state, (current) => {
      if (Option.isNone(current))
        return [Option.none<Change>(), current] as const;
      const [change, next] = put(current.value, rule);
      return [Option.some(change), Option.some(next)] as const;
    });
    if (Option.isNone(action)) return yield* new EngineClosed();
    return action.value;
  });
  const rules = Effect.gen(function* () {
    const current = yield* Ref.get(state);
    if (Option.isNone(current)) return yield* new EngineClosed();
    return Array.from(HashMap.values(current.value), (entry) => ({
      method: entry.match.method,
      path: entry.match.path,
      status: currentResponse(entry).status,
    }));
  });
  return { register, resolve, rules };
});
