import { Schema as S } from "effect";
import { Static } from "./Behavior.js";
export const Decision = S.TaggedUnion({
  Respond: Static.fields,
  Unmatched: {},
});
export type Decision = typeof Decision.Type;
