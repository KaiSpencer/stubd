import { HashMap, Option } from "effect";
import type { CompiledMatcher } from "./CompiledMatcher.js";
import { pathMatches } from "./RuleData.js";

type Ranked = CompiledMatcher & { readonly sequence: number };
export const order = (a: Ranked, b: Ranked) =>
  b.priority - a.priority ||
  a.params - b.params ||
  b.score - a.score ||
  Number(b.conditions.jsonExact !== undefined) -
    Number(a.conditions.jsonExact !== undefined) ||
  b.sequence - a.sequence;
export const candidates = <Entry extends Ranked>(
  rules: HashMap.HashMap<string, readonly Entry[]>,
  method: string,
  path: string,
) => {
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
