import { Schema as S } from "effect";

export const Status = S.Int.check(S.isBetween({ minimum: 200, maximum: 599 }));
const bodyless = [204, 205, 304];
export const allowsBody = (status: number) => !bodyless.includes(status);

// The transport owns framing and connection management. Use a portable
// subset of header values that both Fetch and Node can emit unchanged.
const reserved = [
  "connection",
  "content-length",
  "transfer-encoding",
  "keep-alive",
  "trailer",
  "upgrade",
  "te",
  "proxy-connection",
  "__proto__",
  "constructor",
];
const namePattern = "^[!#$%&'*+.^_`|~0-9A-Za-z-]+$";
const blockedPattern =
  "^(" +
  reserved.join("|").replace(/[a-z]/g, (c) => "[" + c + c.toUpperCase() + "]") +
  ")$";
const name = new RegExp(namePattern, "u");
export const HeaderValue = S.String.check(
  S.isPattern(/^[\t -~]*$/u, { expected: "a single ASCII header value" }),
);
export const Headers = S.Record(S.String, HeaderValue).check(
  S.makeFilter(
    (headers) => {
      const keys = Object.keys(headers);
      return (
        keys.every(
          (k) => name.test(k) && !reserved.includes(k.toLowerCase()),
        ) && new Set(keys.map((k) => k.toLowerCase())).size === keys.length
      );
    },
    {
      expected:
        "unique HTTP header names without framing or connection headers",
      toJsonSchema: () => ({
        propertyNames: {
          pattern: namePattern,
          not: { pattern: blockedPattern },
        },
      }),
    },
  ),
);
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
export const validResponse = S.makeFilter(
  (r: ResponseBody & { readonly method?: string }) => {
    const hasBody = r.text !== undefined || r.json !== undefined;
    if (!hasBody) return r.status !== undefined;
    return (
      (r.text === undefined || r.json === undefined) &&
      r.method !== "HEAD" &&
      allowsBody(r.status ?? 200)
    );
  },
  {
    expected:
      "text or json, or status alone for an empty response. HEAD, 204, 205 and 304 require an empty response",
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
  },
);

// Store the exact wire representation once, independent of caller-owned JSON.
export const Static = S.Struct({
  status: Status,
  headers: Headers,
  body: S.NullOr(S.String),
}).check(
  S.makeFilter((r) => r.body === null || allowsBody(r.status), {
    expected: "an empty response for 204, 205 or 304",
  }),
);
export const Behavior = S.TaggedUnion({ Static: Static.fields });
export type Behavior = typeof Behavior.Type;
