import { FixtureSchema, Summary } from "./Fixture.js";
import * as Http from "./Http.js";
import * as Response from "./Response.js";
import * as Rule from "./Rule.js";
import { Schema as S } from "effect";
import {
  Count,
  RuleId,
  Conditions,
  validConditions,
  MatchOptions,
  HeaderName,
  Change,
  Path,
  Method,
  RuleData,
} from "./RuleData.js";
import {
  RouteResponse,
  validSequence,
  validResponse,
} from "./ResponseInput.js";
export * from "./ResponseInput.js";
export * from "./RuleData.js";
export * from "./Errors.js";
export * from "./Fixture.js";
export * from "./RunReport.js";
import { template as parseTemplate } from "./Template.js";
export {
  randomUuid,
  TemplateUuid,
  templateHeaders,
  maxBytes,
} from "./Template.js";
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
  match: S.optionalKey(MatchOptions),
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
export function checkTemplate(path: string, response: RouteResponse) {
  if (response.template)
    for (const step of [response, ...(response.next ?? [])]) {
      const issue = parseTemplate(
        path,
        step.text ?? step.json ?? null,
        step.text !== undefined,
      ).issue;
      if (issue) return { path: ["template"], issue };
    }
  return true;
}
export const Stub = S.Struct({
  port: RequestedPort,
  path: Path,
  method: Method,
  ...RouteResponse.fields,
  match: S.optionalKey(MatchOptions),
  ...expiry,
}).check(
  validResponse,
  validSequence,
  ephemeral,
  S.makeFilter((o) => checkTemplate(o.path, o)),
);
export const Register = S.Struct({
  port: RequestedPort,
  rule: RuleData,
  ...expiry,
}).check(ephemeral);
export type Register = typeof Register.Type;
export const Start = S.Struct({
  port: RequestedPort,
  fixture: FixtureSchema,
  ...expiry,
}).check(ephemeral);
export const Started = S.TaggedStruct("Started", {
  ...Summary,
  port: Port,
  url: ListenerUrl,
  owner: S.String,
});
export type Start = typeof Start.Type;
export type Started = typeof Started.Type;
export const Stop = S.Struct({ port: Port });
export const Owned = S.Struct({ port: Port, owner: S.optionalKey(S.String) });
export const Registration = S.TaggedStruct("Registered", {
  port: Port,
  url: ListenerUrl,
  action: Change,
  ruleId: RuleId,
});
export const Disposal = S.TaggedStruct("Disposed", {
  port: Port,
  action: S.Literals(["stopped", "absent"]),
});
export type Stop = typeof Owned.Type;
export type Get = typeof Get.Type;
export type Registration = typeof Registration.Type;
export type Disposal = typeof Disposal.Type;

export { Http, Response, Rule };
export const exactRule = (
  method: Method,
  path: Path,
  { next, template, ...first }: RouteResponse,
  options?: MatchOptions,
) => {
  const base = Http.exact(method)(path);
  const draft = options ? base.pipe(Http.matching(options)) : base;
  const response = Response.from(first);
  if (!next)
    return template
      ? new Rule.Rule({
          match: draft.match,
          template,
          behavior: { _tag: "Static", response },
        })
      : Rule.respond(draft, response);
  const [head, ...tail] = next;
  return new Rule.Rule({
    match: draft.match,
    ...(template ? { template } : {}),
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
  ruleId: S.optionalKey(RuleId),
  explain: S.optionalKey(S.Boolean),
  ...Conditions.fields,
}).check(validConditions);
export type RequestFilter = Omit<typeof Filter.Type, "path"> & {
  readonly path?: string;
};
export const Verify = S.Struct({
  ...Filter.fields,
  times: Count,
}).check(validConditions);
export const Wait = S.Struct({
  ...Filter.fields,
  timeoutMs: S.optionalKey(
    S.Int.check(S.isBetween({ minimum: 1, maximum: 60000 })),
  ),
}).check(validConditions);
export const Capture = S.Struct({
  enabled: S.Boolean,
  query: S.optionalKey(S.Boolean),
  headers: S.optionalKey(S.Array(HeaderName)),
});
export type CaptureOptions = Omit<typeof Capture.Type, "enabled">;
export const RecordedRequest = S.Struct({
  revision: S.optionalKey(S.Int),
  id: S.Int,
  timestamp: S.Int,
  method: S.String,
  path: S.String,
  matched: S.Boolean,
  status: S.Int,
  headers: S.Record(S.String, S.String),
  headersTruncated: S.Boolean,
  ruleId: S.optionalKey(RuleId),
  explanations: S.optionalKey(S.Array(S.String)),
  query: S.optionalKey(S.Array(S.Tuple([S.String, S.String]))),
  redacted: S.optionalKey(S.Array(S.String)),
  validJson: S.optionalKey(S.Boolean),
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
  revision: S.optionalKey(S.Int),
  rules: S.Array(
    S.Struct({
      name: S.optionalKey(S.String),
      method: Method,
      path: Path,
      status: S.Int,
      ruleId: RuleId,
      priority: S.Int,
      conditions: S.Array(S.String),
    }),
  ),
});
export const Listeners = S.TaggedStruct("Listeners", { ports: S.Array(Port) });
export type History = typeof History.Type;
export type Rules = typeof Rules.Type;
export type Verified = typeof Verified.Type;
export type Cleared = typeof Cleared.Type;
export type Capturing = typeof Capturing.Type;
export * from "./FixtureTools.js";

export const Explanation = S.TaggedStruct("Explanation", {
  dropped: S.Int,
  requests: S.Array(
    S.Struct({
      id: S.Int,
      method: S.String,
      status: S.Int,
      winner: S.optionalKey(S.String),
      reasons: S.Array(S.String),
      suggestion: S.String,
    }),
  ),
});
export type Explanation = typeof Explanation.Type;
export function explainHistory(history: History) {
  return Explanation.make({
    dropped: history.dropped,
    requests: history.requests.map((r) => {
      const reasons = r.explanations ?? [];
      const suggestion = reasons.some((x) => x.includes("No rule"))
        ? "Check the HTTP method and path with stubd rules."
        : reasons.some((x) => x.includes("state mismatch"))
          ? "Check the preceding state transition or reset the scenario."
          : reasons.some((x) => x.includes("TEMPLATE_"))
            ? "Check template references and the request fields they read."
            : reasons.length
              ? "Compare the rejected fields with the intended rule and check priority."
              : "The winning rule matched without earlier rejections.";
      return {
        id: r.id,
        method: r.method,
        status: r.status,
        ...(r.ruleId ? { winner: r.ruleId } : {}),
        reasons,
        suggestion,
      };
    }),
  });
}
