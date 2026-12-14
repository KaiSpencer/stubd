import { Schema as S } from "effect";
import { Status, Headers, bodyIssue, bodyless } from "./Behavior.js";

// CLI and MCP flatten these fields into a command. SDK callers pass them
// as a separate object. Both shapes use the same cross-field checks.
export const ResponseBody = S.Struct({
  text: S.optionalKey(S.String),
  json: S.optionalKey(S.Json),
  status: S.optionalKey(Status),
  headers: S.optionalKey(Headers),
});
export type ResponseBody = typeof ResponseBody.Type;

// Narrow the SDK options as well as checking untyped input at runtime.
export type ResponseOptions = ResponseBody &
  (
    | { readonly text: string; readonly json?: never }
    | { readonly json: S.Json; readonly text?: never }
    | { readonly status: number; readonly text?: never; readonly json?: never }
  );
export const responseIssue = (
  r: ResponseBody & { readonly method?: string },
) => {
  if (r.text !== undefined && r.json !== undefined)
    return { path: ["json"], issue: "CONFLICTING_BODY_TYPES" };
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
        not: { anyOf: [{ required: ["text"] }, { required: ["json"] }] },
      },
      {
        oneOf: [{ required: ["text"] }, { required: ["json"] }],
        properties: {
          status: { not: { enum: bodyless } },
          method: { not: { const: "HEAD" } },
        },
      },
    ],
  }),
});
