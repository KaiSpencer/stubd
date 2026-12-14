import { Effect, Schema as S, SchemaIssue } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import {
  Failure,
  VerificationFailed,
  HistoryIncomplete,
  WaitTimeout,
  MatchOptions,
  validConditions,
  Filter,
  Wait,
  Verify,
  Capture,
  History,
  Rules,
  Verified,
  Observed,
  Cleared,
  Capturing,
  Listeners,
  StubdError,
  PortInUse,
  ListenFailed,
  ServerClosed,
  RequestTimeout,
  SessionUnavailable,
  IncompatibleProtocol,
  OutcomeUnknown,
  RouteResponse,
  sequenceIssue,
  Path,
  exactRule,
  Method,
  Stub,
  Register,
  responseIssue,
  RuleData,
  InvalidTarget,
  IssueCode,
  fieldIssue,
  Get,
  Stop,
  Registration,
  Disposal,
} from "./Model";
export * from "./Model";

const detail = { message: S.NonEmptyString, suggestion: S.NonEmptyString };
export const Diagnostic = S.Union([
  S.Struct({ ...VerificationFailed.fields, ...detail }),
  S.Struct({ ...HistoryIncomplete.fields, ...detail }),
  S.Struct({ ...WaitTimeout.fields, ...detail }),
  S.Struct({ ...InvalidTarget.fields, ...detail }),
  S.Struct({ ...PortInUse.fields, ...detail }),
  S.Struct({ ...ListenFailed.fields, ...detail }),
  S.Struct({ ...ServerClosed.fields, ...detail }),
  S.Struct({ ...RequestTimeout.fields, ...detail }),
  S.Struct({ ...IncompatibleProtocol.fields, ...detail }),
  S.Struct({ ...SessionUnavailable.fields, ...detail }),
  S.Struct({ ...OutcomeUnknown.fields, ...detail }),
]).pipe(S.toTaggedUnion("_tag"));
export const diagnostic = (error: Failure) =>
  Diagnostic.make({
    ...S.encodeSync(Failure)(error),
    message: error.message,
    suggestion: error.suggestion,
  });
// Format paths without reflecting untrusted request values or response bodies.
const isCode = S.is(IssueCode);
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) => {
    if (issue._tag === "InvalidValue" && isCode(issue.annotations?.message))
      return issue.annotations.message;
    return issue._tag === "MissingKey"
      ? "Required field"
      : issue._tag === "UnexpectedKey"
        ? "Unexpected field"
        : "Invalid value";
  },
  checkHook: (issue) => issue.filter.annotations?.expected,
});
export const invalid = (error: S.SchemaError) =>
  new InvalidTarget({
    issues: formatIssues(error.issue).issues.map((i) => {
      const path = (i.path ?? []).map(String);
      // Dynamic header and JSON keys can themselves contain supplied data.
      const end = path.findIndex(
        (k) =>
          k === "headers" || k === "json" || k === "query" || k === "jsonExact",
      );
      const fields = end < 0 ? path : path.slice(0, end + 1);
      if (isCode(i.message)) return fieldIssue(i.message, fields);
      switch (fields.at(-1) ?? "") {
        case "status":
          return fieldIssue("INVALID_STATUS", fields);
        case "headers":
          return fieldIssue("INVALID_HEADER", fields);
        case "json":
          return fieldIssue("INVALID_JSON", fields);
        default:
          return fieldIssue("INVALID_FIELD", fields, i.message);
      }
    }),
  });
export const strict = { errors: "all", onExcessProperty: "error" } as const;
const SdkRule = S.Struct({
  method: Method,
  path: Path,
  response: RouteResponse,
  match: S.optionalKey(MatchOptions),
}).check(
  S.makeFilter(({ method, response }) => {
    const first = responseIssue({ ...response, method });
    const issue =
      first === true ? sequenceIssue({ ...response, method }) : first;
    return issue === true
      ? true
      : { ...issue, path: ["response", ...issue.path] };
  }),
);
export const decodeSdkRule = Effect.fnUntraced(function* (
  method: Method,
  path: unknown,
  response: unknown,
  match?: unknown,
) {
  const input = yield* S.decodeUnknownEffect(SdkRule)(
    { method, path, response, ...(match === undefined ? {} : { match }) },
    strict,
  ).pipe(Effect.mapError(invalid));
  return exactRule(input.method, input.path, input.response, input.match);
});
export const decodeStub = (input: unknown) =>
  S.decodeUnknownEffect(Stub)(input, strict).pipe(Effect.mapError(invalid));
export const decodeRule = (input: unknown) =>
  S.decodeUnknownEffect(RuleData)(input, strict).pipe(Effect.mapError(invalid));
export const decodeGet = (input: unknown) =>
  S.decodeUnknownEffect(Get)(input, strict).pipe(Effect.mapError(invalid));
export const decodeStop = (input: unknown) =>
  S.decodeUnknownEffect(Stop)(input, strict).pipe(Effect.mapError(invalid));
const digits = S.String.check(S.isPattern(/^[0-9]+$/)).pipe(
  S.decodeTo(S.FiniteFromString),
);
const address = S.TemplateLiteralParser([":", digits, "/", S.String]);
const bare = S.TemplateLiteralParser([":", digits]);
export const target = Effect.fnUntraced(function* (raw: string) {
  const [, port, , suffix] = yield* S.decodeUnknownEffect(
    S.Union([address, bare]),
  )(raw).pipe(Effect.mapError(invalid));
  return { port, path: "/" + (suffix ?? "") };
});
export const stopTarget = Effect.fnUntraced(function* (raw: string) {
  const [, port] = yield* S.decodeUnknownEffect(bare)(raw).pipe(
    Effect.mapError(invalid),
  );
  return { port };
});
export const inspections = {
  list: {
    payload: S.Record(S.String, S.Never),
    success: Listeners,
    error: S.Never,
  },
  rules: { payload: Stop, success: Rules, error: StubdError },
  clear: { payload: Stop, success: Cleared, error: StubdError },
  capture: {
    payload: S.Struct({ ...Stop.fields, ...Capture.fields }),
    success: Capturing,
    error: StubdError,
  },
  requests: {
    payload: S.Struct({ ...Stop.fields, ...Filter.fields }).check(
      validConditions,
    ),
    success: History,
    error: StubdError,
  },
  verify: {
    payload: S.Struct({ ...Stop.fields, ...Verify.fields }).check(
      validConditions,
    ),
    success: Verified,
    error: StubdError,
  },
  waitFor: {
    payload: S.Struct({ ...Stop.fields, ...Wait.fields }).check(
      validConditions,
    ),
    success: Observed,
    error: StubdError,
  },
};
export const operations = {
  ...inspections,
  get: { payload: Get, success: Registration, error: StubdError },
  stub: { payload: Stub, success: Registration, error: StubdError },
  stop: { payload: Stop, success: Disposal, error: S.Never },
};
export const Api = RpcGroup.make(
  Rpc.make("register", { ...operations.stub, payload: Register }),
  Rpc.make("stop", operations.stop),
  Rpc.make("list", inspections.list),
  Rpc.make("rules", inspections.rules),
  Rpc.make("clear", inspections.clear),
  Rpc.make("capture", inspections.capture),
  Rpc.make("requests", inspections.requests),
  Rpc.make("verify", inspections.verify),
  Rpc.make("waitFor", inspections.waitFor),
);
