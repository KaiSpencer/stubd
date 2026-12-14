import type { RecordedRequest } from "@stubd/core";
import type { makeHistory } from "./History";
import { Effect, Schema, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { Decision, type Resolve } from "@stubd/core/engine";

// Only the standalone listener owns this miss policy.
const respond = Decision.match({
  Respond: ({ response: { status, headers, content: body } }) =>
    body === null
      ? HttpServerResponse.empty({ status, headers })
      : HttpServerResponse.text(body, { status, headers }),
  Unmatched: () => HttpServerResponse.empty({ status: 404 }),
});

type Request = HttpServerRequest.HttpServerRequest;
const visible = new Set([
  "accept",
  "content-type",
  "content-length",
  "user-agent",
]);
const headersOf = (request: Request) => {
  const pairs: [string, string][] = [];
  let size = 0;
  let headersTruncated = false;
  for (const [name, value] of Object.entries(request.headers)) {
    const safe = visible.has(name) ? value : "[redacted]";
    size += name.length + safe.length;
    if (size > 4096 || pairs.length >= 64) {
      headersTruncated = true;
      break;
    }
    pairs.push([name, safe]);
  }
  return {
    headers: Object.freeze(Object.fromEntries(pairs)),
    headersTruncated,
  };
};
type Body = Pick<RecordedRequest, "capture" | "body">;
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
  const text = yield* request.stream.pipe(
    Stream.takeWhile((chunk) => (bytes += chunk.length) <= limit),
    Stream.decodeText(),
    Stream.mkString,
    Effect.catch(() => Effect.succeed(undefined)),
    Effect.timeoutOrElse({
      duration: 2000,
      orElse: () => Effect.succeed(undefined),
    }),
  );
  if (bytes > limit) return { capture: "too-large" };
  if (text === undefined) return unavailable;
  if (/[/+]json(?:;|$)/i.test(request.headers["content-type"] ?? "")) {
    const body = yield* Schema.decodeUnknownEffect(
      Schema.fromJsonString(Schema.Json),
    )(text).pipe(
      Effect.map((value) => (freezeBody(value) ? value : text)),
      Effect.catch(() => Effect.succeed(text)),
    );
    return { capture: "captured", body };
  }
  return { capture: "captured", body: text };
});

export const httpAdapter = Effect.fnUntraced(function* (
  resolve: Resolve,
  history?: Effect.Success<typeof makeHistory>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const recording = history ? yield* history.begin : undefined;
  return yield* resolve({ method: request.method, target: request.url }).pipe(
    Effect.flatMap(
      Effect.fnUntraced(function* (decision: Decision) {
        const response = respond(decision);
        if (recording) {
          const body: Body = recording.enabled
            ? yield* readBody(request)
            : { capture: "off" };
          yield* recording.append({
            method: request.method,
            path: request.url.split("?", 1)[0] ?? "",
            matched: decision._tag === "Respond",
            status: response.status,
            ...headersOf(request),
            ...body,
          });
        }
        if (decision._tag === "Respond" && decision.response.delayMs)
          yield* Effect.sleep(decision.response.delayMs);
        return response;
      }),
    ),
    Effect.catchTag("EngineClosed", () =>
      Effect.succeed(HttpServerResponse.empty({ status: 503 })),
    ),
  );
});
