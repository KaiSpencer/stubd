import { Clock, Deferred, Effect, Schema } from "effect";
import {
  Capture,
  type Evidence,
  checkFields,
  checkBody,
  needsJson,
  normalize,
  pathMatches,
  Capturing,
  Cleared,
  Filter,
  History,
  HistoryIncomplete,
  invalid,
  Observed,
  type RecordedRequest,
  ServerClosed,
  strict,
  VerificationFailed,
  Verified,
  Verify,
  Wait,
  WaitTimeout,
} from "@stubd/core";

const capacity = 100;

type Row = Omit<RecordedRequest, "id" | "timestamp">;
const relevant = (filter: typeof Filter.Type, r: Row) =>
  (filter.method === undefined || filter.method === r.method) &&
  (filter.path === undefined || pathMatches(filter.path, r.path)) &&
  (filter.ruleId === undefined || filter.ruleId === r.ruleId) &&
  (filter.matched === undefined || filter.matched === r.matched);
const matches = (filter: typeof Filter.Type) => {
  const conditions = normalize(filter);
  return (r: Row, live?: Evidence) => {
    if (!relevant(filter, r)) return false;
    const data = live ?? {
      ...r,
      bodyKnown: r.capture === "captured",
      ...(r.validJson && r.body !== undefined ? { json: r.body } : {}),
    };
    const issue = checkFields(conditions, data) ?? checkBody(conditions, data);
    return issue === "unknown" ? undefined : !issue;
  };
};
const present = (r: RecordedRequest, explain?: boolean) => {
  if (explain) return r;
  const { explanations: _, ...row } = r;
  return Object.freeze(row);
};

export const makeHistory = Effect.gen(function* () {
  let closed = false;
  let settings: typeof Capture.Type = { enabled: false };
  let generation = 0;
  let sequence = 0;
  let dropped = 0;
  const entries: RecordedRequest[] = [];
  const waiters = new Map<
    Deferred.Deferred<RecordedRequest, ServerClosed>,
    { accept: ReturnType<typeof matches>; filter: typeof Filter.Type }
  >();
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      closed = true;
      entries.length = 0;
      for (const waiter of waiters.keys())
        yield* Deferred.fail(waiter, new ServerClosed());
    }),
  );

  // An upload started before clear must not repopulate the new history.
  const begin = Effect.gen(function* () {
    const epoch = generation;
    const capture = settings;
    const timestamp = yield* Clock.currentTimeMillis;
    const append = Effect.fnUntraced(function* (data: Row, live?: Evidence) {
      if (closed || generation !== epoch) return;
      const request = Object.freeze({ ...data, id: ++sequence, timestamp });
      if (entries.length === capacity) {
        entries.shift();
        dropped++;
      }
      entries.push(request);
      for (const [waiter, { accept, filter }] of waiters)
        if (accept(request, live))
          yield* Deferred.succeed(waiter, present(request, filter.explain));
    }, Effect.uninterruptible);
    const requiresBody = (row: Row, live: Evidence) => {
      for (const { filter } of waiters.values())
        if (
          needsJson(filter) &&
          relevant(filter, row) &&
          !checkFields(normalize(filter), live)
        )
          return true;
      return false;
    };
    return { ...capture, append, requiresBody };
  });
  const requests = Effect.fn("History.requests")(function* (
    input: unknown = {},
  ) {
    const filter = yield* Schema.decodeUnknownEffect(Filter)(
      input,
      strict,
    ).pipe(Effect.mapError(invalid));
    if (closed) return yield* new ServerClosed();
    const accept = matches(filter);
    const rows: RecordedRequest[] = [];
    for (const row of entries) {
      const result = accept(row);
      if (result === undefined)
        return yield* new HistoryIncomplete({ dropped });
      if (result) rows.push(present(row, filter.explain));
    }
    return History.make({
      requests: rows,
      dropped,
      capturing: settings.enabled,
    });
  });
  const verify = Effect.fn("History.verify")(function* (input: unknown) {
    const filter = yield* Schema.decodeUnknownEffect(Verify)(
      input,
      strict,
    ).pipe(Effect.mapError(invalid));
    if (closed) return yield* new ServerClosed();
    if (dropped) return yield* new HistoryIncomplete({ dropped });
    const { times: _, ...fields } = filter;
    const count = (yield* requests(fields)).requests.length;
    if (count !== filter.times)
      return yield* new VerificationFailed({
        expected: filter.times,
        actual: count,
      });
    return Verified.make({ count });
  });
  const waitFor = Effect.fn("History.waitFor")(function* (input: unknown = {}) {
    const filter = yield* Schema.decodeUnknownEffect(Wait)(input, strict).pipe(
      Effect.mapError(invalid),
    );
    const timeoutMs = filter.timeoutMs ?? 5000;
    const accept = matches(filter);
    const waiter = yield* Deferred.make<RecordedRequest, ServerClosed>();
    const request = yield* Effect.acquireUseRelease(
      Effect.sync(() => waiters.set(waiter, { accept, filter })),
      () =>
        Effect.suspend(() => {
          if (closed) return Effect.fail(new ServerClosed());
          const existing = entries.find((r) => accept(r));
          return existing
            ? Effect.succeed(present(existing, filter.explain))
            : Deferred.await(waiter);
        }),
      () => Effect.sync(() => waiters.delete(waiter)),
    ).pipe(
      Effect.timeoutOrElse({
        duration: timeoutMs,
        orElse: () => new WaitTimeout({ timeoutMs }),
      }),
    );
    return Observed.make({ request });
  });
  const clear = Effect.gen(function* () {
    if (closed) return yield* new ServerClosed();
    const count = entries.length;
    generation++;
    entries.length = 0;
    dropped = 0;
    return Cleared.make({ count });
  });
  const capture = Effect.fn("History.capture")(function* (input: unknown) {
    const options = yield* Schema.decodeUnknownEffect(Capture)(
      input,
      strict,
    ).pipe(Effect.mapError(invalid));
    if (closed) return yield* new ServerClosed();
    settings = options.enabled
      ? {
          ...options,
          headers: Object.freeze(
            (options.headers ?? []).map((h) => h.toLowerCase()),
          ),
        }
      : { enabled: false };
    return Capturing.make(settings);
  });
  return { begin, requests, verify, waitFor, clear, capture };
});
