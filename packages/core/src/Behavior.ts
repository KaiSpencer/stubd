import { Schema as S, type Pipeable } from "effect";

export const Status = S.Int.check(S.isBetween({ minimum: 200, maximum: 599 }));
export const bodyless = Object.freeze([204, 205, 304]);
const allowsBody = (status: number) => !bodyless.includes(status);

// The transport owns framing and connection management. Use a portable
// subset of header values that both Fetch and Node can emit unchanged.
const reserved = [
  "connection",
  "content-encoding",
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
export const namePattern = "^[!#$%&'*+.^_`|~0-9A-Za-z-]+$";
const insensitive = (names: readonly string[]) =>
  "^(" +
  names.join("|").replace(/[a-z]/g, (c) => "[" + c + c.toUpperCase() + "]") +
  ")$";
const blockedPattern = insensitive(reserved);
export const HeaderName = S.String.check(
  S.isPattern(new RegExp(namePattern, "u"), {
    toJsonSchema: () => [{ pattern: namePattern }, true],
  }),
);
const validName = S.is(HeaderName);
export const HeaderValue = S.String.check(
  S.isPattern(/^[\t -~]*$/u, { expected: "a single ASCII header value" }),
);
export const Headers = S.Record(S.String, HeaderValue).check(
  S.makeFilter(
    (headers) => {
      const seen = new Set<string>();
      for (const [key, value] of Object.entries(headers)) {
        const lower = key.toLowerCase();
        if (reserved.includes(lower))
          return { path: [], issue: "RESERVED_HEADER" };
        if (
          !validName(key) ||
          seen.has(lower) ||
          (lower === "content-type" && !value.trim())
        )
          return { path: [], issue: "INVALID_HEADER" };
        seen.add(lower);
      }
      return true;
    },
    {
      toJsonSchema: () => ({
        patternProperties: {
          [insensitive(["content-type"])]: { pattern: "[^ \t]" },
        },
        propertyNames: {
          pattern: namePattern,
          not: { pattern: blockedPattern },
        },
      }),
    },
  ),
);
export const bodyIssue = (
  method: string | undefined,
  status: number,
  field: string,
) => {
  if (method === "HEAD" || !allowsBody(status))
    return { path: [field], issue: "BODY_NOT_ALLOWED" };
  return true;
};
export const Body = S.TaggedUnion({
  Empty: {},
  Text: { text: S.String },
  Json: { value: S.Json },
});
export const Delay = S.Int.check(S.isBetween({ minimum: 0, maximum: 60000 }));
export const StateName = S.String.check(S.isMinLength(1), S.isMaxLength(80));
export const StreamSpec = S.Struct({
  chunks: S.NonEmptyArray(S.NonEmptyString).check(S.isMaxLength(1000)),
  intervalMs: S.optionalKey(Delay),
  sse: S.optionalKey(S.Boolean),
  interrupt: S.optionalKey(S.Boolean),
});
export const delivery = {
  setState: S.optionalKey(StateName),
  fault: S.optionalKey(
    S.Literals(["reset", "drop"]).annotate({
      description:
        "Close the socket before sending headers. Reset requests a TCP reset where supported.",
    }),
  ),
  stream: S.optionalKey(
    StreamSpec.annotate({
      description:
        "Send text chunks with optional spacing, SSE data framing and interruption.",
    }),
  ),
};
export const chunkText = (chunk: string, sse = false) =>
  sse
    ? chunk
        .split(/\r\n?|\n/)
        .map((line) => "data: " + line)
        .join("\n") + "\n\n"
    : chunk;
const fields = S.Struct({
  ...delivery,
  delayMs: S.optionalKey(Delay),
  status: Status,
  headers: Headers,
  body: Body,
}).check(
  S.makeFilter(
    ({ status, body, fault, stream }) =>
      !(fault && stream) &&
      (!(fault || stream) || body._tag === "Empty") &&
      ((body._tag === "Empty" && !stream) ||
        bodyIssue(undefined, status, "body")),
  ),
);

// Copy every JSON container before freezing. The caller retains its own data.
function snapshot(value: S.Json): S.Json {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return Object.freeze(value.map(snapshot));
  return Object.freeze(
    Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, snapshot(item)]),
    ),
  );
}

// The schema is shared by authoring, RPC, behaviors and decisions. The
// serialized payload is private, so rule inspection retains the body type.
export class HttpResponse extends S.Class<HttpResponse, Pipeable.Pipeable>(
  "@stubd/HttpResponse",
)(fields) {
  readonly #content: string | null;
  // Like Rule, preserve Schema's input and options. All construction paths
  // must snapshot and normalize the validated fields, including RPC decode.
  // @effect-diagnostics-next-line overriddenSchemaConstructor:off
  constructor(input: typeof fields.Type, options?: S.MakeOptions) {
    super(input, options);
    const body = Object.freeze(
      this.body._tag === "Json"
        ? { ...this.body, value: snapshot(this.body.value) }
        : { ...this.body },
    );
    const type =
      body._tag === "Json" ? "application/json" : "text/plain; charset=utf-8";
    const headers = Object.fromEntries(
      Object.entries(this.headers).map(([k, v]) => [k.toLowerCase(), v.trim()]),
    );
    if (this.stream) {
      Object.assign(this, {
        stream: Object.freeze({
          ...this.stream,
          chunks: Object.freeze([...this.stream.chunks]),
        }),
      });
      headers["content-type"] ??= this.stream.sse ? "text/event-stream" : type;
    }
    if (body._tag !== "Empty") headers["content-type"] ??= type;
    this.#content =
      body._tag === "Empty"
        ? null
        : body._tag === "Text"
          ? body.text
          : JSON.stringify(body.value);
    Object.assign(this, {
      headers: Object.freeze(headers),
      body,
    });
    Object.freeze(this);
  }
  get content() {
    return this.#content;
  }
}
export const Behavior = S.TaggedUnion({
  Static: { response: HttpResponse },
  Sequence: { response: HttpResponse, next: S.NonEmptyArray(HttpResponse) },
});
export type Behavior = typeof Behavior.Type;
