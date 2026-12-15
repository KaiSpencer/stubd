import type { RecordedRequest } from "@stubd/core";
import type { makeHistory } from "./History";
import { Effect, Schema, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  Decision,
  type Resolve,
  BodyUnavailable,
  type Trace,
  type Evidence,
  isJsonType,
  parseQuery,
} from "@stubd/core/engine";

// Only the standalone listener owns this miss policy.
const respond = Decision.match({
  Respond: ({ response: { status, headers, content: body } }) =>
    body === null
      ? HttpServerResponse.empty({ status, headers })
      : HttpServerResponse.text(body, { status, headers }),
  Unmatched: () => HttpServerResponse.empty({ status: 404 }),
});

type Request = HttpServerRequest.HttpServerRequest;
const visibleHeaders = new Set([
  "accept",
  "content-type",
  "content-length",
  "user-agent",
]);
const headersOf = (request: Request, allow: readonly string[] = []) => {
  const redacted: string[] = [];
  const pairs: [string, string][] = [];
  let size = 0;
  let headersTruncated = false;
  for (const [name, value] of Object.entries(request.headers)) {
    const show = visibleHeaders.has(name) || allow.includes(name);
    const safe = show ? value : "[redacted]";
    size += name.length + safe.length;
    if (size > 4096 || pairs.length >= 64) {
      headersTruncated = true;
      break;
    }
    if (!show) redacted.push(name);
    pairs.push([name, safe]);
  }
  return {
    headers: Object.freeze(Object.fromEntries(pairs)),
    headersTruncated,
    redacted: Object.freeze(redacted),
  };
};
type Body = Pick<RecordedRequest, "capture" | "body" | "validJson"> & {
  timeout?: boolean;
};
const unavailable: Body = { capture: "unavailable" };
// The parser owns these containers. Freeze them before exposing them to
// callers and fall back to text for nesting too deep for RPC serialization.
function freezeBody(value: Schema.Json, depth = 0): boolean {
  if (value === null || typeof value !== "object") return true;
  if (depth >= 64) return false;
  Object.freeze(value);
  return Object.values(value).every((child) => freezeBody(child, depth + 1));
}
const readBody = Effect.fnUntraced(function* (
  request: Request,
): Effect.fn.Return<Body> {
  const limit = 16384;
  if (Number(request.headers["content-length"]) > limit)
    return { capture: "too-large" };
  let bytes = 0;
  let timeout = false;
  const text = yield* request.stream.pipe(
    Stream.takeWhile((chunk) => (bytes += chunk.length) <= limit),
    Stream.decodeText(),
    Stream.mkString,
    Effect.catch(() => Effect.succeed(undefined)),
    Effect.timeoutOrElse({
      duration: 2000,
      orElse: () => {
        timeout = true;
        return Effect.succeed(undefined);
      },
    }),
  );
  if (bytes > limit) return { capture: "too-large" };
  if (text === undefined) return { ...unavailable, timeout };
  if (isJsonType(request.headers["content-type"])) {
    return yield* Schema.decodeUnknownEffect(
      Schema.fromJsonString(Schema.Json),
    )(text).pipe(
      Effect.map((body): Body =>
        freezeBody(body)
          ? { capture: "captured", body, validJson: true }
          : { capture: "captured", body: text, validJson: false },
      ),
      Effect.catch(() =>
        Effect.succeed<Body>({
          capture: "captured",
          body: text,
          validJson: false,
        }),
      ),
    );
  }
  return { capture: "captured", body: text };
});
const evidence = (body: Body): Evidence => ({
  headers: {},
  bodyKnown: body.capture === "captured",
  ...(body.validJson && body.body !== undefined ? { json: body.body } : {}),
});
export const httpAdapter = Effect.fnUntraced(function* (
  resolve: Resolve,
  history?: Effect.Success<typeof makeHistory>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const recording = history ? yield* history.begin : undefined;
  const trace: Trace = { explanations: [] };
  // Resolution, live waits and retained capture share one lazy stream read.
  const read = yield* Effect.cached(readBody(request));
  const inspect = Effect.flatMap(read, (body) =>
    body.capture === "captured"
      ? Effect.succeed(evidence(body))
      : Effect.fail(
          new BodyUnavailable({
            reason:
              body.capture === "too-large"
                ? "too-large"
                : body.timeout
                  ? "timeout"
                  : "unavailable",
          }),
        ),
  );
  const { method, headers, url: target } = request;
  let delayMs = 0;
  const response = yield* resolve(
    { method, target, headers },
    inspect,
    trace,
  ).pipe(
    Effect.map((decision) => {
      if (decision._tag === "Respond") delayMs = decision.response.delayMs ?? 0;
      return respond(decision);
    }),
    Effect.catchTag("BodyUnavailable", (e) => {
      if (trace.explanations.length === 5) trace.explanations.pop();
      trace.explanations.push("Body " + e.reason);
      return Effect.succeed(
        HttpServerResponse.empty({
          status:
            e.reason === "too-large" ? 413 : e.reason === "timeout" ? 408 : 400,
        }),
      );
    }),
    Effect.catchTag("EngineClosed", () =>
      Effect.succeed(HttpServerResponse.empty({ status: 503 })),
    ),
  );
  if (recording) {
    const query = Object.freeze(parseQuery(target));
    const row = {
      method,
      path: target.split("?", 1)[0] ?? "",
      ...(trace.revision === undefined ? {} : { revision: trace.revision }),
      matched: !!trace.ruleId,
      status: response.status,
      ...headersOf(request, recording.headers),
      ...(trace.ruleId ? { ruleId: trace.ruleId } : {}),
      explanations: Object.freeze(trace.explanations),
      ...(recording.query && target.length <= 16384 ? { query } : {}),
      capture: "off" as const,
    };
    const fields = { headers, query };
    const body: Body =
      recording.enabled || recording.requiresBody(row, fields)
        ? yield* read
        : { capture: "off" };
    const { timeout: _, ...captured } = body;
    yield* recording.append(recording.enabled ? { ...row, ...captured } : row, {
      ...evidence(body),
      ...fields,
    });
  }
  if (delayMs) yield* Effect.sleep(delayMs);
  return response;
});
