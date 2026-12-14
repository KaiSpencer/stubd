import { Behavior } from "./Behavior.js";

// A description can be reused. Each adapter creates a fresh response per request.
export const text = (text: string): Behavior =>
  Object.freeze(Behavior.cases.Text.make({ text }));
