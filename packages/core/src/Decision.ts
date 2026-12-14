import { Schema as S } from "effect";
import { HttpResponse } from "./Behavior.js";
export const Decision = S.TaggedUnion({
  Respond: { response: HttpResponse },
  Unmatched: {},
});
export type Decision = typeof Decision.Type;
