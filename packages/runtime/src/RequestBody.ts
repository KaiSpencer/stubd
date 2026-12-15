import type { RecordedRequest } from "@stubd/core";
import { BodyUnavailable, type Evidence, isJsonType } from "@stubd/core/engine";
import { Effect, Schema, Stream } from "effect";
import type { HttpServerRequest } from "effect/http";
import { bodyReadTimeoutMs, maxBodyBytes, maxJsonDepth } from "./Limits";

type Request = HttpServerRequest.HttpServerRequest;
export type Body = Pick<RecordedRequest, "capture" | "body" | "validJson"> & {
  timeout?: boolean;
};
const unavailable: Body = { capture: "unavailable" };
// The parser owns these containers. Freeze them before exposing them to
// callers and fall back to text for nesting too deep for RPC serialization.
function freezeBody(value: Schema.Json, depth = 0): boolean {
  if (value === null || typeof value !== "object") return true;
  if (depth >= maxJsonDepth) return false;
  Object.freeze(value);
  return Object.values(value).every((child) => freezeBody(child, depth + 1));
}
export const readBody = Effect.fnUntraced(function* (
  request: Request,
): Effect.fn.Return<Body> {
  if (Number(request.headers["content-length"]) > maxBodyBytes)
    return { capture: "too-large" };
  let bytes = 0;
  let timeout = false;
  const text = yield* request.stream.pipe(
    Stream.takeWhile((chunk) => (bytes += chunk.length) <= maxBodyBytes),
    Stream.decodeText(),
    Stream.mkString,
    Effect.catch(() => Effect.succeed(undefined)),
    Effect.timeoutOrElse({
      duration: bodyReadTimeoutMs,
      orElse: () => {
        timeout = true;
        return Effect.succeed(undefined);
      },
    }),
  );
  if (bytes > maxBodyBytes) return { capture: "too-large" };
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
export const evidence = (body: Body): Evidence => ({
  headers: {},
  bodyKnown: body.capture === "captured",
  ...(body.validJson && body.body !== undefined ? { json: body.body } : {}),
});
export const inspectBody = (body: Body) =>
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
      );
