import { Clock, Deferred, Effect, Schema } from "effect";
import {
  Capture,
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
const matches = (filter: typeof Filter.Type) => (r: RecordedRequest) =>
  (filter.method === undefined || filter.method === r.method) &&
  (filter.path === undefined || filter.path === r.path) &&
  (filter.matched === undefined || filter.matched === r.matched);

export const makeHistory = Effect.gen(function* () {
  let closed = false;
  let capturing = false;
  let generation = 0;
  let sequence = 0;
  let dropped = 0;
  const entries: RecordedRequest[] = [];
  const waiters = new Map<
    Deferred.Deferred<RecordedRequest, ServerClosed>,
    (request: RecordedRequest) => boolean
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
    const enabled = capturing;
    const timestamp = yield* Clock.currentTimeMillis;
    const append = Effect.fnUntraced(function* (
      data: Omit<RecordedRequest, "id" | "timestamp">,
    ) {
      if (closed || generation !== epoch) return;
      const request = Object.freeze({ ...data, id: ++sequence, timestamp });
      if (entries.length === capacity) {
        entries.shift();
        dropped++;
      }
      entries.push(request);
      for (const [waiter, accept] of waiters)
        if (accept(request)) yield* Deferred.succeed(waiter, request);
    }, Effect.uninterruptible);
    return { enabled, append };
  });
  const requests = Effect.fn("History.requests")(function* (
    input: unknown = {},
  ) {
    const filter = yield* Schema.decodeUnknownEffect(Filter)(
      input,
      strict,
    ).pipe(Effect.mapError(invalid));
    if (closed) return yield* new ServerClosed();
    return History.make({
      requests: entries.filter(matches(filter)),
      dropped,
      capturing,
    });
  });
  const verify = Effect.fn("History.verify")(function* (input: unknown) {
    const filter = yield* Schema.decodeUnknownEffect(Verify)(
      input,
      strict,
    ).pipe(Effect.mapError(invalid));
    if (closed) return yield* new ServerClosed();
    if (dropped) return yield* new HistoryIncomplete({ dropped });
    const count = entries.filter(matches(filter)).length;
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
      Effect.sync(() => waiters.set(waiter, accept)),
      () =>
        Effect.suspend(() => {
          if (closed) return Effect.fail(new ServerClosed());
          const existing = entries.find(accept);
          return existing ? Effect.succeed(existing) : Deferred.await(waiter);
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
    const { enabled } = yield* Schema.decodeUnknownEffect(Capture)(
      input,
      strict,
    ).pipe(Effect.mapError(invalid));
    if (closed) return yield* new ServerClosed();
    capturing = enabled;
    return Capturing.make({ enabled });
  });
  return { begin, requests, verify, waitFor, clear, capture };
});
