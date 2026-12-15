import { Effect, Stream, Schema } from "effect";
import { chunkText, Decision, type Resolve } from "@stubd/core/engine";

class StreamInterrupted extends Schema.TaggedError<StreamInterrupted>()(
  "StreamInterrupted",
  {},
) {}

// The host owns interception and fallback. Never clone or read the request
// body, and give each match a fresh, independently consumable Fetch response.
const respond = Decision.match({
  Respond: ({
    response: { status, headers, content: body, stream, fault },
  }) => {
    if (fault) return Response.error();
    if (!stream) return new Response(body, { status, headers });
    const chunks = Stream.fromIterable(stream.chunks.entries()).pipe(
      Stream.mapEffect(([i, chunk]) =>
        Effect.as(
          i && stream.intervalMs
            ? Effect.sleep(stream.intervalMs)
            : Effect.void,
          chunkText(chunk, stream.sse),
        ),
      ),
      Stream.encodeText,
    );
    const end = Stream.fromEffectDrain(
      Effect.andThen(
        Effect.sleep(stream.intervalMs || 1),
        Effect.fail(new StreamInterrupted()),
      ),
    );
    return new Response(
      Stream.toReadableStream(
        stream.interrupt ? Stream.concat(chunks, end) : chunks,
      ),
      { status, headers },
    );
  },
  Unmatched: () => undefined,
});
export const webAdapter = (origin: string, resolve: Resolve) => {
  const allowed = new URL(origin).origin;
  return Effect.fnUntraced(function* (request: Request) {
    const url = new URL(request.url);
    if (url.origin !== allowed || allowed === "null") return;
    const decision = yield* resolve({
      method: request.method,
      headers: Object.fromEntries(request.headers),
      target: url.pathname + url.search,
    });
    if (decision._tag === "Respond" && decision.response.delayMs)
      yield* Effect.sleep(decision.response.delayMs);
    return respond(decision);
  });
};
