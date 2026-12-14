import { Schema } from "effect";
export const targets = ["cli", "mcp", "js", "effect"] as const;
export type Target = (typeof targets)[number];
export type Via = "all" | Target | readonly [Target, ...Target[]];
const selection = Schema.decodeUnknownSync(
  Schema.Literals([...targets, "all", "process"]),
);
export function select(value: string) {
  const filter = selection(value);
  return targets.filter(
    (t) =>
      filter === "all" ||
      filter === t ||
      (filter === "process" && (t === "cli" || t === "mcp")),
  );
}
export function expand(via: Via) {
  const names = via === "all" ? targets : typeof via === "string" ? [via] : via;
  if (
    !names.length ||
    names.some((t) => !targets.includes(t)) ||
    new Set(names).size !== names.length
  )
    throw new Error("Expected one or more unique Stubd interfaces");
  return names;
}

export function checkCoverage(
  selected: readonly Target[],
  rows: Map<string, Partial<Record<Target, string>>>,
) {
  for (const target of selected) {
    const entries = [...rows].filter(([, row]) => row[target] !== undefined);
    if (!entries.length)
      throw new Error("No contracts registered for " + target);
    for (const [name, row] of entries)
      if (row[target] === "pending")
        throw new Error(name + " did not run on " + target);
  }
}
