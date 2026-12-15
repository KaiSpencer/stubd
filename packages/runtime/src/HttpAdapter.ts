import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  Decision,
  type Resolve,
  type Trace,
  maxExplanations,
} from "@stubd/core/engine";
import type { makeHistory } from "./History";
import { inspectBody, readBody } from "./RequestBody";
import { recordRequest } from "./RequestCapture";

const empty = (status: number) => ({
  response: HttpServerResponse.empty({ status }),
  delayMs: 0,
});

// Only the standalone listener owns this miss policy.
const respond = Decision.match({
  Respond: ({ response: { status, headers, content: body, delayMs = 0 } }) => ({
    response:
      body === null
        ? HttpServerResponse.empty({ status, headers })
        : HttpServerResponse.text(body, { status, headers }),
    delayMs,
  }),
  Unmatched: () => empty(404),
});

export type ObserveRequest = (trace: Trace, status: number) => void;
export const httpAdapter = Effect.fnUntraced(function* (
  resolve: Resolve,
  history?: Effect.Success<typeof makeHistory>,
  observe?: ObserveRequest,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const recording = history ? yield* history.begin : undefined;
  const trace: Trace = { explanations: [] };
  if (observe) trace.rejected = [];
  // Resolution, live waits and retained capture share one lazy stream read.
  const read = yield* Effect.cached(readBody(request));
  const inspect = Effect.flatMap(read, inspectBody);
  const { method, headers, url: target } = request;
  const { response, delayMs } = yield* resolve(
    { method, target, headers },
    inspect,
    trace,
  ).pipe(
    Effect.map(respond),
    Effect.catchTag("BodyUnavailable", (e) => {
      if (trace.explanations.length === maxExplanations)
        trace.explanations.pop();
      trace.explanations.push("Body " + e.reason);
      return Effect.succeed(
        empty(
          e.reason === "too-large" ? 413 : e.reason === "timeout" ? 408 : 400,
        ),
      );
    }),
    Effect.catchTag("EngineClosed", () => Effect.succeed(empty(503))),
  );
  observe?.(trace, response.status);
  if (recording)
    yield* recordRequest(recording, request, trace, response.status, read);
  if (delayMs) yield* Effect.sleep(delayMs);
  return response;
});
