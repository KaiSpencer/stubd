import { Effect } from "effect";
import { Decision, type Resolve } from "@stubd/core/engine";

// The host owns interception and fallback. Never clone or read the request
// body, and give each match a fresh, independently consumable Fetch response.
const respond = Decision.match({
  Respond: ({ response: { status, headers, content: body } }) =>
    new Response(body, { status, headers }),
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
