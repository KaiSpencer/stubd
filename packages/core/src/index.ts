import { Effect, Schema as S } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import {
  Failure,
  InvalidTarget,
  Get,
  Stop,
  Registration,
  Disposal,
} from "./Model";
export * from "./Model";

export const diagnostic = (error: Failure) => ({
  _tag: error._tag,
  code: error.code,
  ...("port" in error ? { port: error.port } : {}),
  message: error.message,
  suggestion: error.suggestion,
});
const invalid = () => new InvalidTarget();
const strict = { onExcessProperty: "error" } as const;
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
export const change = (
  previous: string | undefined,
  next: string,
): Registration["action"] =>
  previous === undefined
    ? "created"
    : previous === next
      ? "unchanged"
      : "updated";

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
