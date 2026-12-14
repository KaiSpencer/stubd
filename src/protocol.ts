import { Schema as S } from "effect";

const port = S.Int.check(S.isBetween({ minimum: 1, maximum: 65535 }));
const id = S.Int.check(S.isGreaterThan(0));
const path = S.String.check(S.isPattern(/^\/[^?#\s]*$/));
const method = S.Literals([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);
const target = { method, port, path };
const step = S.Union([
  S.Int.check(S.isBetween({ minimum: 200, maximum: 599 })),
  S.Literal("disconnect"),
]);
const opt = S.optionalKey;
export const disposable = S.Struct({
  method,
  path,
  sequence: S.NonEmptyArray(step),
});
export const operations = {
  route: S.Struct({
    ...disposable.fields,
    port,
    delayMs: opt(S.Int.check(S.isBetween({ minimum: 0, maximum: 60000 }))),
    body: opt(S.String),
    contentType: opt(S.String.check(S.isPattern(/^[ -~]+$/))),
  }),
  requests: S.Struct({ port: opt(port), path: opt(path), method: opt(method) }),
  inspect: S.Struct({ id }),
  diff: S.Struct({ from: id, to: id }),
  wait: S.Struct({
    ...target,
    count: id,
    timeoutMs: S.Int.check(S.isBetween({ minimum: 1, maximum: 300000 })),
  }),
  assert: S.Struct({
    ...target,
    count: opt(S.Int.check(S.isGreaterThanOrEqualTo(0))),
    sameHeader: opt(S.String.check(S.isPattern(/^[a-zA-Z0-9_-]+$/))),
    sameBody: opt(S.Boolean),
  }),
  reset: S.Struct({ port }),
  stop: S.Struct({ port: opt(port) }),
  list: S.Struct({}),
};
export type Op = keyof typeof operations;
export type Command = {
  [K in Op]: { op: K; args: (typeof operations)[K]["Type"] };
}[Op];
export type Route = typeof operations.route.Type;
export type Result = { code: 0 | 1 | 2; message: string; data?: unknown };
export function sequenceOf(steps: string) {
  return steps
    .split(",")
    .map((x) =>
      x === "disconnect" ? x : /^[0-9]{3}$/.test(x) ? Number(x) : NaN,
    );
}
export function parse(op: string, args: unknown): Command {
  if (!Object.hasOwn(operations, op)) throw Error("Unknown operation");
  const schema = operations[op as Op];
  const decoded = S.decodeUnknownSync(schema as S.Codec<unknown, unknown>)(
    args,
    { onExcessProperty: "error" },
  );
  return { op, args: decoded } as Command;
}
export const ok = (message: string, data?: unknown): Result => ({
  code: 0,
  message,
  data,
});
export const fail = (message: string, data?: unknown): Result => ({
  code: 1,
  message,
  data,
});
export const error = (e: unknown): Result => ({
  code: 2,
  message: e instanceof Error ? e.message : String(e),
});
