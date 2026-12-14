import { Effect, Schema as S, SchemaIssue } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import {
  Failure,
  Issue,
  ResponseBody,
  Path,
  GetRule,
  InvalidTarget,
  Get,
  Stop,
  Registration,
  Disposal,
} from "./Model";
export * from "./Model";

export const Diagnostic = S.Struct({
  _tag: S.String,
  code: S.String,
  message: S.String,
  suggestion: S.String,
  port: S.optionalKey(S.Int),
  issues: S.optionalKey(S.Array(Issue)),
});
export const diagnostic = (error: Failure) =>
  Diagnostic.make({
    ...(error._tag === "InvalidTarget" ? { issues: error.issues } : {}),
    _tag: error._tag,
    code: error.code,
    ...("port" in error ? { port: error.port } : {}),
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
const SdkGet = S.Struct({ path: Path, response: ResponseBody });
export const decodeSdkGet = Effect.fnUntraced(function* (
  path: unknown,
  response: unknown,
) {
  const input = yield* S.decodeUnknownEffect(SdkGet)(
    { path, response },
    strict,
  ).pipe(Effect.mapError(invalid));
  return GetRule.make({ path: input.path, text: input.response.text });
});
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
  return yield* decodeStop({ port });
});
export const operations = {
  get: {
    description:
      "Set a static GET response. Port 0 allocates an unused loopback port.",
    payload: Get,
    success: Registration,
    error: Failure,
  },
  stop: {
    description: "Stop a listener owned by this session. Safe to repeat.",
    payload: Stop,
    success: Disposal,
    error: Failure,
  },
};
export const Api = RpcGroup.make(
  Rpc.make("get", operations.get),
  Rpc.make("stop", operations.stop),
);
