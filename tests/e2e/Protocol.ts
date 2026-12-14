import { Schema } from "effect";
import { Registration, Disposal } from "../../packages/core/src/Model";
import { deepStrictEqual } from "node:assert";

export const registration = Schema.decodeUnknownSync(Registration);
export const disposal = Schema.decodeUnknownSync(Disposal);
const text = Schema.Struct({
  type: Schema.Literal("text"),
  text: Schema.String,
});
const success = Schema.decodeUnknownSync(
  Schema.Struct({
    isError: Schema.optionalKey(Schema.Literal(false)),
    content: Schema.Tuple([text]),
    structuredContent: Schema.Unknown,
  }),
);
export function toolSuccess(raw: unknown) {
  const result = success(raw);
  deepStrictEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}
