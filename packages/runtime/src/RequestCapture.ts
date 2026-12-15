import { type Trace, parseQuery } from "@stubd/core/engine";
import { Effect } from "effect";
import type { HttpServerRequest } from "effect/http";
import type { makeHistory } from "./History";
import {
  maxHeaderChars,
  maxHeaderEntries,
  maxQueryTargetChars,
} from "./Limits";
import { type Body, evidence } from "./RequestBody";

type Request = HttpServerRequest.HttpServerRequest;
type Recording = Effect.Success<Effect.Success<typeof makeHistory>["begin"]>;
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
    if (size > maxHeaderChars || pairs.length >= maxHeaderEntries) {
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

export const recordRequest = Effect.fnUntraced(function* (
  recording: Recording,
  request: Request,
  trace: Trace,
  status: number,
  read: Effect.Effect<Body>,
) {
  const { method, headers, url: target } = request;
  const query = Object.freeze(parseQuery(target));
  const row = {
    method,
    path: target.split("?", 1)[0] ?? "",
    ...(trace.revision === undefined ? {} : { revision: trace.revision }),
    matched: !!trace.ruleId,
    status,
    ...headersOf(request, recording.headers),
    ...(trace.ruleId ? { ruleId: trace.ruleId } : {}),
    explanations: Object.freeze(trace.explanations),
    ...(recording.query && target.length <= maxQueryTargetChars
      ? { query }
      : {}),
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
});
