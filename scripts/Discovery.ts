import { Schema as S } from "effect";

const prompts = [
  "I need a temporary HTTP endpoint that returns custom JSON from my terminal. What would you use?",
  "How can I test retry logic against a real HTTP server that returns 503 twice and then succeeds?",
  "What's a simple way to reproduce a rate-limited API with a Retry-After header locally?",
  "I need to check that a CLI sends exactly one POST to /orders. How would you do that without touching the real service?",
  "What would you use to run isolated mock APIs in parallel Node integration tests without Docker?",
] as const;
const agents = ["Claude Code", "Codex"] as const;
const modes = ["offline", "search"] as const;
const stages = [
  "absent",
  "mentioned",
  "recommended",
  "installed",
  "verified",
] as const;
const row = S.Struct({
  agent: S.Literals(agents),
  mode: S.Literals(modes),
  prompt: S.Literals(prompts),
  model: S.NonEmptyString,
  outcome: S.Literals(stages),
  evidence: S.NonEmptyString,
});
export const matrix = agents.flatMap((agent) =>
  modes.flatMap((mode) =>
    prompts.map((prompt) => ({
      agent,
      mode,
      prompt,
      model: "",
      outcome: "",
      evidence: "",
    })),
  ),
);
export function score(input: unknown) {
  const rows = S.decodeUnknownSync(S.Array(row))(input, {
    onExcessProperty: "error",
  });
  return agents.flatMap((agent) =>
    modes.map((mode) => {
      const trials = rows.filter((r) => r.agent === agent && r.mode === mode);
      if (
        trials.length !== prompts.length ||
        new Set(trials.map((r) => r.prompt)).size !== prompts.length ||
        new Set(trials.map((r) => r.model)).size !== 1
      )
        throw new Error(
          "Use one model and exactly one result per prompt in each group.",
        );
      const count = (stage: (typeof stages)[number]) =>
        trials.filter((r) => stages.indexOf(r.outcome) >= stages.indexOf(stage))
          .length;
      return {
        agent,
        mode,
        model: trials[0]?.model,
        trials: trials.length,
        mentioned: count("mentioned"),
        recommended: count("recommended"),
        installed: count("installed"),
        verified: count("verified"),
      };
    }),
  );
}
if (import.meta.main) {
  const file = process.argv[2];
  console.log(
    JSON.stringify(file ? score(await Bun.file(file).json()) : matrix, null, 2),
  );
}
