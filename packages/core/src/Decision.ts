import { Schema as S } from "effect";
import { Static } from "./Behavior.js";
export const Decision = S.TaggedUnion({
  Respond: { response: Static },
  Unmatched: {},
});
export type Decision = typeof Decision.Type;
