import type { Transport } from "./Transport";
import { Clock, Effect, Exit, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  Decision,
  chunkText,
  HttpResponse,
  type Resolve,
  type Trace,
  type Evidence,
  maxExplanations,
} from "@stubd/core/engine";
import type { makeHistory } from "./History";
import { evidence, inspectBody, readBody } from "./RequestBody";
import { recordRequest } from "./RequestCapture";

type Disconnect = NonNullable<Transport["Service"]["disconnect"]>;
const empty = (status: number): HttpResponse =>
  new HttpResponse({ status, headers: {}, body: { _tag: "Empty" } });
const respond = Decision.match({
  Respond: ({ response }) => response,
  Unmatched: () => empty(404),
});
const render = (
  { status, headers, content, stream }: HttpResponse,
  interrupt: () => void,
) => {
  if (!stream)
    return content === null
      ? HttpServerResponse.empty({ status, headers })
      : HttpServerResponse.text(content, { status, headers });
  const chunks = Stream.fromIterable(stream.chunks.entries()).pipe(
    Stream.mapEffect(([i, chunk]) =>
      Effect.as(
        i && stream.intervalMs ? Effect.sleep(stream.intervalMs) : Effect.void,
        chunkText(chunk, stream.sse),
      ),
    ),
    Stream.encodeText,
  );
  const end = Stream.fromEffectDrain(
    Effect.andThen(
      Effect.sleep(stream.intervalMs || 1),
      Effect.sync(interrupt),
    ),
  );
  return HttpServerResponse.stream(
    stream.interrupt ? Stream.concat(chunks, end) : chunks,
    { status, headers },
  );
};
export type ObserveRequest = (
  trace: Trace,
  status: number,
  arrival: bigint,
  headers: Evidence["headers"],
) => void | {
  ready: (() => void) | undefined;
  inspect: ((body: Evidence) => void) | undefined;
};
export const httpAdapter = Effect.fnUntraced(function* (
  resolve: Resolve,
  history?: Effect.Success<typeof makeHistory>,
  currentObserver?: () => ObserveRequest,
  disconnect?: Disconnect,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  // Pin the check window before reading the body. A clear or reload can
  // replace the counters while the upload is pending.
  const observe = currentObserver?.();
  const arrival = yield* Clock.currentTimeNanos;
  const recording = history ? yield* history.begin : undefined;
  const trace: Trace = { explanations: [] };
  if (observe) trace.rejected = [];
  // Resolution, live waits and retained capture share one lazy stream read.
  const read = yield* Effect.cached(readBody(request));
  const inspect = Effect.flatMap(read, inspectBody);
  const { method, headers, url: target } = request;
  const response = yield* resolve(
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
  const check = observe?.(
    trace,
    response.fault ? 0 : response.status,
    arrival,
    headers,
  );
  const finishJson = check?.inspect;
  if (finishJson)
    yield* Effect.onExit(read, (exit) =>
      Effect.sync(() =>
        finishJson(
          Exit.isSuccess(exit) ? evidence(exit.value) : { headers: {} },
        ),
      ),
    );
  if (recording)
    yield* recordRequest(
      recording,
      request,
      trace,
      response.fault ? 0 : response.status,
      read,
    );
  if (response.delayMs) yield* Effect.sleep(response.delayMs);
  check?.ready?.();
  if ((response.fault || response.stream?.interrupt) && !disconnect)
    return HttpServerResponse.empty({ status: 501 });
  if (response.fault) disconnect?.(request, response.fault);
  return render(response, () => disconnect?.(request, "reset"));
});
