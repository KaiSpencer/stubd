import { Schema as S } from "effect";
import {
  delivery,
  Delay,
  Status,
  Headers,
  bodyIssue,
  bodyless,
} from "./Behavior.js";

// CLI and MCP flatten these fields into a command. SDK callers pass them
// as a separate object. Both shapes use the same cross-field checks.
export const ResponseBody = S.Struct({
  ...delivery,
  delayMs: S.optionalKey(
    Delay.annotate({
      description: "Wait this many milliseconds before responding.",
      examples: [250],
    }),
  ),
  text: S.optionalKey(
    S.String.annotate({
      description: "Plain text body. Omit json when using text.",
    }),
  ),
  json: S.optionalKey(
    S.Json.annotate({
      description: "JSON response body. Omit text when using json.",
      examples: [{ available: true }],
    }),
  ),
  status: S.optionalKey(
    Status.annotate({
      description: "HTTP status. Omit the body for 204, 205 and 304.",
      examples: [200, 201, 503],
    }),
  ),
  headers: S.optionalKey(
    Headers.annotate({
      description: "Response headers with string values.",
      examples: [{ "Retry-After": "1" }],
    }),
  ),
});
export type ResponseBody = typeof ResponseBody.Type;

// Narrow the SDK options as well as checking untyped input at runtime.
type PayloadKey = "fault" | "stream" | "text" | "json";
type Step = ResponseBody &
  (
    | {
        [K in PayloadKey]: Required<Pick<ResponseBody, K>> &
          Partial<Record<Exclude<PayloadKey, K>, never>>;
      }[PayloadKey]
    | ({ readonly status: number } & Partial<Record<PayloadKey, never>>)
  );
export const responseIssue = (
  r: ResponseBody & { readonly method?: string },
) => {
  if (
    [r.text, r.json, r.stream, r.fault].filter((x) => x !== undefined).length >
    1
  )
    return { path: ["json"], issue: "CONFLICTING_BODY_TYPES" };
  if (r.fault) return true;
  if (r.stream) return bodyIssue(r.method, r.status ?? 200, "stream");
  if (r.text === undefined && r.json === undefined)
    return (
      r.status !== undefined || {
        path: ["status"],
        issue: "MISSING_RESPONSE",
      }
    );
  return bodyIssue(
    r.method,
    r.status ?? 200,
    r.text !== undefined ? "text" : "json",
  );
};
export const validResponse = S.makeFilter(responseIssue, {
  toJsonSchema: () => ({
    oneOf: [
      {
        required: ["status"],
        not: {
          anyOf: ["text", "json", "stream", "fault"].map((k) => ({
            required: [k],
          })),
        },
      },
      {
        required: ["fault"],
        not: {
          anyOf: ["text", "json", "stream"].map((k) => ({ required: [k] })),
        },
      },
      {
        oneOf: ["text", "json", "stream"].map((k) => ({ required: [k] })),
        not: { required: ["fault"] },
        properties: {
          status: { not: { enum: bodyless } },
        },
      },
    ],
  }),
});

export type ResponseOptions = Step & {
  readonly template?: boolean;
  readonly next?: readonly [Step, ...Step[]];
};
export const RouteResponse = S.Struct({
  ...ResponseBody.fields,
  template: S.optionalKey(S.Boolean),
  next: S.optionalKey(
    S.NonEmptyArray(ResponseBody.check(validResponse)).annotate({
      description:
        "One response per subsequent match. The final response repeats.",
      examples: [[{ status: 201 }]],
    }),
  ),
});
export type RouteResponse = typeof RouteResponse.Type;
export const sequenceIssue = (
  r: RouteResponse & { readonly method?: string },
) => {
  if (r.method !== "HEAD") return true;
  const i = r.next?.findIndex(
    (step) =>
      step.text !== undefined ||
      step.json !== undefined ||
      step.stream !== undefined,
  );
  return (
    i === undefined || i < 0 || { path: ["next", i], issue: "BODY_NOT_ALLOWED" }
  );
};
export const validSequence = S.makeFilter(sequenceIssue, {
  toJsonSchema: () => ({
    if: { properties: { method: { const: "HEAD" } }, required: ["method"] },
    then: {
      not: {
        anyOf: ["text", "json", "stream"].map((k) => ({ required: [k] })),
      },
      properties: {
        next: {
          items: {
            not: {
              anyOf: ["text", "json", "stream"].map((k) => ({ required: [k] })),
            },
          },
        },
      },
    },
  }),
});
