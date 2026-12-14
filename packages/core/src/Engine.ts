// This subpath deliberately has no dependency on the listener or RPC model.
import { Effect, HashMap, Option, Ref, Schema as S } from "effect";
import { type Change, type GetRule, ResponseBody } from "./Rules.js";
export * from "./Rules.js";

// The adapter selects one target (e.g. listener or origin) and supplies its
// origin-form request target. Don't decode escapes or normalize trailing slashes.
export const RequestView = S.Struct({ method: S.String, target: S.String });
export type RequestView = typeof RequestView.Type;
export const Decision = S.TaggedUnion({
  Respond: ResponseBody.fields,
  Unmatched: {},
});
export type Decision = typeof Decision.Type;
export class EngineClosed extends S.TaggedError<EngineClosed>()(
  "EngineClosed",
  {},
) {}

// A consumer that serves requests needs no write access to the rules.
export type Resolve = (
  request: RequestView,
) => Effect.Effect<Decision, EngineClosed>;
// Replies are reused across readers, including untyped JavaScript adapters.
const unmatched = Object.freeze(Decision.cases.Unmatched.make({}));
type Reply = typeof Decision.cases.Respond.Type;
type Rules = HashMap.HashMap<string, Reply>;

const decide = (rules: Rules, request: RequestView): Decision => {
  if (request.method !== "GET") return unmatched;
  const [path = ""] = request.target.split("?", 1);
  return Option.getOrElse(HashMap.get(rules, path), () => unmatched);
};

const put = (rules: Rules, rule: GetRule): readonly [Change, Rules] => {
  const previous = HashMap.get(rules, rule.path);
  if (Option.isSome(previous) && previous.value.text === rule.text)
    return ["unchanged", rules];
  const reply = Object.freeze(Decision.cases.Respond.make({ text: rule.text }));
  return [
    Option.isNone(previous) ? "created" : "updated",
    HashMap.set(rules, rule.path, reply),
  ];
};

// Each binding owns an independent scope. A closed binding is a failure,
// never a miss that an adapter might forward upstream.
export const make = Effect.gen(function* () {
  const state = yield* Ref.make(Option.some(HashMap.empty<string, Reply>()));
  yield* Effect.addFinalizer(() => Ref.set(state, Option.none()));
  const resolve: Resolve = Effect.fnUntraced(function* (request: RequestView) {
    const rules = yield* Ref.get(state);
    if (Option.isNone(rules)) return yield* new EngineClosed();
    return decide(rules.value, request);
  });
  const register = Effect.fnUntraced(function* (rule: GetRule) {
    const action = yield* Ref.modify(state, (current) => {
      if (Option.isNone(current))
        return [Option.none<Change>(), current] as const;
      const [change, next] = put(current.value, rule);
      return [Option.some(change), Option.some(next)] as const;
    });
    if (Option.isNone(action)) return yield* new EngineClosed();
    return action.value;
  });
  return { register, resolve };
});
