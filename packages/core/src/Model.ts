import * as Http from "./Http.js";
import * as Response from "./Response.js";
import * as Rule from "./Rule.js";
import { Schema as S } from "effect";
import { Change, Path, Method, RuleData } from "./RuleData.js";
import {
  RouteResponse,
  validSequence,
  validResponse,
} from "./ResponseInput.js";
export * from "./ResponseInput.js";
export * from "./RuleData.js";
export * from "./Errors.js";
export const Port = S.Int.check(
  S.isBetween({ minimum: 1, maximum: 65535 }),
).pipe(S.brand("Port"));
export type Port = typeof Port.Type;
export const RequestedPort = S.Union([S.Literal(0), Port]);
export type RequestedPort = typeof RequestedPort.Type;
export const SessionName = S.String.check(
  S.isPattern(/^[a-zA-Z0-9_-]{1,40}$/),
).pipe(S.brand("SessionName"));
export type SessionName = typeof SessionName.Type;
export const SocketPath = S.String.check(S.isStartingWith("/")).pipe(
  S.brand("SocketPath"),
);
export type SocketPath = typeof SocketPath.Type;
export const ListenerUrl = S.TemplateLiteral([
  "http://127.0.0.1:",
  Port,
  S.Union([Path, S.Literal("")]),
])
  .check(S.isPattern(/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}(?:\/[^?#]*)?$/))
  .pipe(S.brand("ListenerUrl"));
export type ListenerUrl = typeof ListenerUrl.Type;
export const Get = S.Struct({
  port: RequestedPort,
  path: Path,
  text: S.String,
});
const expiry = {
  ttlMs: S.optionalKey(
    S.Int.check(S.isBetween({ minimum: 1, maximum: 86400000 })),
  ),
};
const ephemeral = S.makeFilter(
  (i: { readonly port: number; readonly ttlMs?: number }) =>
    i.ttlMs === undefined ||
    i.port === 0 || { path: ["ttlMs"], issue: "INVALID_FIELD" },
  {
    toJsonSchema: () => ({
      dependentSchemas: { ttlMs: { properties: { port: { const: 0 } } } },
    }),
  },
);
export const Stub = S.Struct({
  port: RequestedPort,
  path: Path,
  method: Method,
  ...RouteResponse.fields,
  ...expiry,
}).check(validResponse, validSequence, ephemeral);
export const Register = S.Struct({
  port: RequestedPort,
  rule: RuleData,
  ...expiry,
}).check(ephemeral);
export type Register = typeof Register.Type;
export const Stop = S.Struct({ port: Port });
export const Registration = S.TaggedStruct("Registered", {
  port: Port,
  url: ListenerUrl,
  action: Change,
});
export const Disposal = S.TaggedStruct("Disposed", {
  port: Port,
  action: S.Literals(["stopped", "absent"]),
});
export type Stop = typeof Stop.Type;
export type Get = typeof Get.Type;
export type Registration = typeof Registration.Type;
export type Disposal = typeof Disposal.Type;

export { Http, Response, Rule };
export const exactRule = (
  method: Method,
  path: Path,
  { next, ...first }: RouteResponse,
) => {
  const draft = Http.exact(method)(path);
  const response = Response.from(first);
  if (!next) return Rule.respond(draft, response);
  const [head, ...tail] = next;
  return new Rule.Rule({
    match: draft.match,
    behavior: {
      _tag: "Sequence",
      response,
      next: [Response.from(head), ...tail.map(Response.from)],
    },
  });
};

export const Filter = S.Struct({
  method: S.optionalKey(Method),
  path: S.optionalKey(Path),
  matched: S.optionalKey(S.Boolean),
});
export type RequestFilter = Omit<typeof Filter.Type, "path"> & {
  readonly path?: string;
};
export const Verify = S.Struct({
  ...Filter.fields,
  times: S.Int.check(S.isGreaterThanOrEqualTo(0)),
});
export const Wait = S.Struct({
  ...Filter.fields,
  timeoutMs: S.optionalKey(
    S.Int.check(S.isBetween({ minimum: 1, maximum: 60000 })),
  ),
});
export const Capture = S.Struct({ enabled: S.Boolean });
export const RecordedRequest = S.Struct({
  id: S.Int,
  timestamp: S.Int,
  method: S.String,
  path: S.String,
  matched: S.Boolean,
  status: S.Int,
  headers: S.Record(S.String, S.String),
  headersTruncated: S.Boolean,
  capture: S.Literals(["off", "captured", "too-large", "unavailable"]),
  body: S.optionalKey(S.Json),
});
export type RecordedRequest = typeof RecordedRequest.Type;
export const History = S.TaggedStruct("History", {
  requests: S.Array(RecordedRequest),
  dropped: S.Int,
  capturing: S.Boolean,
});
export const Verified = S.TaggedStruct("Verified", { count: S.Int });
export const Observed = S.TaggedStruct("Observed", {
  request: RecordedRequest,
});
export const Cleared = S.TaggedStruct("Cleared", { count: S.Int });
export const Capturing = S.TaggedStruct("Capturing", Capture.fields);
export const Rules = S.TaggedStruct("Rules", {
  rules: S.Array(S.Struct({ method: Method, path: Path, status: S.Int })),
});
export const Listeners = S.TaggedStruct("Listeners", { ports: S.Array(Port) });
export type History = typeof History.Type;
export type Rules = typeof Rules.Type;
export type Verified = typeof Verified.Type;
export type Cleared = typeof Cleared.Type;
export type Capturing = typeof Capturing.Type;
