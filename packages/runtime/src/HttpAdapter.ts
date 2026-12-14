import { Effect } from "effect";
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

export const httpAdapter = Effect.fnUntraced(function* (resolve: Resolve) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return yield* resolve({ method: request.method, target: request.url }).pipe(
    Effect.map(respond),
    Effect.catchTag("EngineClosed", () =>
      Effect.succeed(HttpServerResponse.empty({ status: 503 })),
    ),
  );
});
