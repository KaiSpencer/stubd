import { Schema as S } from "effect";
export const ResponseBody = S.Struct({ text: S.String });
export type ResponseBody = typeof ResponseBody.Type;

export const Behavior = S.TaggedUnion({ Text: ResponseBody.fields });
export type Behavior = typeof Behavior.Type;
