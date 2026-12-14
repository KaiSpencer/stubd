import { Schema as S } from "effect";
import { ResponseBody } from "./Behavior.js";
export const Decision = S.TaggedUnion({
  Respond: ResponseBody.fields,
  Unmatched: {},
});
export type Decision = typeof Decision.Type;
