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

export const description = Schema.decodeUnknownSync(
  Schema.Struct({
    tools: Schema.Array(Schema.Struct({ name: Schema.String })),
    cli: Schema.Struct({
      get: Schema.Array(Schema.String),
      post: Schema.Array(Schema.String),
      stop: Schema.Array(Schema.String),
    }),
  }),
);
export const listedTools = Schema.decodeUnknownSync(
  Schema.Struct({ tools: Schema.Array(Schema.Unknown) }),
);
export const failure = Schema.decodeUnknownSync(
  Schema.Struct({
    code: Schema.String,
    message: Schema.String,
    suggestion: Schema.String,
  }),
);
export const toolFailure = Schema.decodeUnknownSync(
  Schema.Struct({
    isError: Schema.Literal(true),
    content: Schema.Tuple([text]),
  }),
);
