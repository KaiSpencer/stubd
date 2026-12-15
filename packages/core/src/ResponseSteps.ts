import type { Behavior } from "./Behavior.js";

// Each registration owns its cursor. A pinned request keeps its original steps.
export const responseSteps = (behavior: Behavior) => {
  const responses = Object.freeze(
    behavior._tag === "Sequence"
      ? ([behavior.response, ...behavior.next] as const)
      : ([behavior.response] as const),
  );
  let cursor = 0;
  const peek = () => responses[cursor] ?? responses[0];
  const reserve = () => {
    const response = peek();
    if (cursor + 1 < responses.length) cursor++;
    return response;
  };
  return { responses, peek, reserve, index: () => cursor };
};
