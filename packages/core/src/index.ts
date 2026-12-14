import { Effect, Schema as S, SchemaIssue } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import {
  Failure,
  StubdError,
  PortInUse,
  ListenFailed,
  ServerClosed,
  RequestTimeout,
  SessionUnavailable,
  OutcomeUnknown,
  ResponseBody,
  Path,
  exactRule,
  Method,
  Stub,
  Register,
  validResponse,
  RuleData,
  InvalidTarget,
  Get,
  Stop,
  Registration,
  Disposal,
} from "./Model";
export * from "./Model";

const detail = { message: S.NonEmptyString, suggestion: S.NonEmptyString };
export const Diagnostic = S.Union([
  S.Struct({ ...InvalidTarget.fields, ...detail }),
  S.Struct({ ...PortInUse.fields, ...detail }),
  S.Struct({ ...ListenFailed.fields, ...detail }),
  S.Struct({ ...ServerClosed.fields, ...detail }),
  S.Struct({ ...RequestTimeout.fields, ...detail }),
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
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) =>
    issue._tag === "MissingKey"
      ? "Required field"
      : issue._tag === "UnexpectedKey"
        ? "Unexpected field"
        : "Invalid value",
  checkHook: (issue) => issue.filter.annotations?.expected ?? "Invalid value",
});
export const invalid = (error: S.SchemaError) =>
  new InvalidTarget({
    issues: formatIssues(error.issue).issues.map((i) => ({
      path: (i.path ?? []).map(String),
      message: i.message,
    })),
  });
const strict = { errors: "all", onExcessProperty: "error" } as const;
const SdkRule = S.Struct({
  method: Method,
  path: Path,
  response: ResponseBody.check(validResponse),
}).check(
  S.makeFilter(
    ({ method, response }) =>
      method !== "HEAD" ||
      (response.text === undefined && response.json === undefined),
    { expected: "an empty HEAD response" },
  ),
);
export const decodeSdkRule = Effect.fnUntraced(function* (
  method: Method,
  path: unknown,
  response: unknown,
) {
  const input = yield* S.decodeUnknownEffect(SdkRule)(
    { method, path, response },
    strict,
  ).pipe(Effect.mapError(invalid));
  return exactRule(input.method, input.path, input.response);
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
export const operations = {
  stub: {
    description:
      "Set an exact method and path. Supply text or json, or status alone for no body. HEAD, 204, 205 and 304 require no body. Port 0 allocates a listener.",
    payload: Stub,
    success: Registration,
    error: StubdError,
  },
  get: {
    description:
      "Set a static GET response. Port 0 allocates an unused loopback port.",
    payload: Get,
    success: Registration,
    error: StubdError,
  },
  stop: {
    description: "Stop a listener owned by this session. Safe to repeat.",
    payload: Stop,
    success: Disposal,
    error: S.Never,
  },
};
export const Api = RpcGroup.make(
  Rpc.make("register", { ...operations.stub, payload: Register }),
  Rpc.make("stop", operations.stop),
);
