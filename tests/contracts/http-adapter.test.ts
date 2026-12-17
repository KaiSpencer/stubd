import { expect, test } from "bun:test";
import { Clock, Deferred, Effect, Fiber, Stream } from "effect";
import { HttpServerRequest } from "effect/http";
import { TestClock } from "effect/testing";
import { Fixture, stub } from "stubd";
import { counters } from "../../packages/core/src";
import { Decision, type Resolve } from "../../packages/core/src/Engine";
import { makeHistory } from "../../packages/runtime/src/History";
import { httpAdapter } from "../../packages/runtime/src/HttpAdapter";
import { testEffect } from "./effect";

test("matching and capture share the inclusive 16 KiB UTF-8 boundary", async () => {
  await using api = await stub();
  await api.capture(true);
  const { url } = await api.post(
    "/size",
    { status: 201 },
    { json: { ok: true } },
  );
  const data = { ok: true, data: "é".repeat(8000) };
  const json = JSON.stringify(data);
  const body = json + " ".repeat(16384 - new TextEncoder().encode(json).length);
  const post = (suffix: string) =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body + suffix,
    });
  expect((await post("")).status).toBe(201);
  expect((await post(" ")).status).toBe(413);
  const [exact, over] = await api.requests();
  expect(exact?.body).toEqual(data);
  expect(over?.capture).toBe("too-large");
  expect(over?.body).toBeUndefined();
});

const miss = Decision.cases.Unmatched.make({});
const inspect: Resolve = (_, read) =>
  read ? Effect.as(read, miss) : Effect.succeed(miss);
const serve = (
  history: Effect.Success<typeof makeHistory>,
  resolve: Resolve,
  request: Request,
  stream?: Stream.Stream<Uint8Array>,
) => {
  const input = HttpServerRequest.fromWeb(request);
  if (stream) Object.defineProperty(input, "stream", { value: stream });
  return httpAdapter(resolve, history).pipe(
    Effect.provideService(HttpServerRequest.HttpServerRequest, input),
  );
};

testEffect(
  "stream reads are lazy, shared and bounded without a content length",
  TestClock.layer(),
  Effect.gen(function* () {
    const history = yield* makeHistory;
    let reads = 0;
    const stream = Stream.suspend(() => {
      reads++;
      return Stream.make(new Uint8Array(16384), new Uint8Array(1));
    });
    const request = new Request("http://localhost/", { method: "POST" });
    const skip = () => Effect.succeed(miss);
    yield* serve(history, skip, request, stream);
    expect(reads).toBe(0);
    yield* history.capture({ enabled: true });
    expect((yield* serve(history, inspect, request, stream)).status).toBe(413);
    expect(reads).toBe(1);
    expect((yield* serve(history, skip, request, stream)).status).toBe(404);
    expect((yield* history.requests()).requests.map((r) => r.capture)).toEqual([
      "off",
      "too-large",
      "too-large",
    ]);
  }),
);

testEffect(
  "body timeout closes the stream, interruption skips recording",
  TestClock.layer(),
  Effect.gen(function* () {
    const history = yield* makeHistory;
    yield* history.capture({ enabled: true });
    const start = Effect.gen(function* () {
      const opened = yield* Deferred.make<void>();
      const closed = yield* Deferred.make<void>();
      const stream = Stream.fromEffect(
        Deferred.succeed(opened, undefined).pipe(Effect.andThen(Effect.never)),
      ).pipe(Stream.ensuring(Deferred.succeed(closed, undefined)));
      const fiber = yield* Effect.forkChild(
        serve(
          history,
          inspect,
          new Request("http://localhost/", { method: "POST" }),
          stream,
        ),
      );
      yield* Deferred.await(opened);
      return { fiber, closed };
    });
    const slow = yield* start;
    yield* TestClock.adjust(1999);
    expect(yield* Deferred.isDone(slow.closed)).toBeFalse();
    yield* TestClock.adjust(1);
    expect((yield* Fiber.join(slow.fiber)).status).toBe(408);
    expect(yield* Deferred.isDone(slow.closed)).toBeTrue();
    const cancelled = yield* start;
    yield* Fiber.interrupt(cancelled.fiber);
    expect(yield* Deferred.isDone(cancelled.closed)).toBeTrue();
    const rows = (yield* history.requests({ explain: true })).requests;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      capture: "unavailable",
      explanations: ["Body timeout"],
    });
    expect(rows[0]).not.toHaveProperty("timeout");
  }),
);

testEffect(
  "history counts redacted headers and the full query target at their limits",
  TestClock.layer(),
  Effect.gen(function* () {
    const history = yield* makeHistory;
    yield* history.capture({ enabled: true, query: true });
    const send = (headers: Record<string, string>, size = 4) =>
      serve(
        history,
        () => Effect.succeed(miss),
        new Request("http://localhost/?x=" + "a".repeat(size - 4), { headers }),
      );
    const many = Object.fromEntries(
      Array.from({ length: 64 }, (_, i) => ["x-" + i, "secret"]),
    );
    yield* send(many);
    yield* send({ ...many, "x-extra": "secret" });
    const headers = {
      accept: "a".repeat(4096 - "accept".length - "x[redacted]".length),
      x: "secret".repeat(800),
    };
    yield* send(headers, 16384);
    yield* send({ ...headers, accept: headers.accept + "a" }, 16385);
    const rows = (yield* history.requests()).requests;
    expect(rows.map((r) => r.headersTruncated)).toEqual([
      false,
      true,
      false,
      true,
    ]);
    expect(rows[1]?.redacted).toHaveLength(64);
    expect(rows[2]?.headers["x"]).toBe("[redacted]");
    expect(rows[2]?.query?.[0]?.[1]).toHaveLength(16380);
    expect(rows[3]?.query).toBeUndefined();
    expect(JSON.stringify(rows)).not.toContain("secret");
  }),
);

testEffect(
  "read errors return 400 without retaining stream diagnostics",
  TestClock.layer(),
  Effect.gen(function* () {
    const history = yield* makeHistory;
    yield* history.capture({ enabled: true });
    const request = new Request("http://localhost/", {
      method: "POST",
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error("secret"));
        },
      }),
    });
    expect((yield* serve(history, inspect, request)).status).toBe(400);
    const rows = (yield* history.requests({ explain: true })).requests;
    expect(rows[0]).toMatchObject({
      capture: "unavailable",
      explanations: ["Body unavailable"],
    });
    expect(JSON.stringify(rows)).not.toContain("secret");
  }),
);

testEffect(
  "a live wait shares the matcher read without retaining private evidence",
  TestClock.layer(),
  Effect.gen(function* () {
    const history = yield* makeHistory;
    const pending = yield* Effect.forkChild(
      history.waitFor({
        headers: { "X-Key": "secret" },
        json: { token: "secret" },
      }),
      { startImmediately: true },
    );
    let reads = 0;
    const stream = Stream.suspend(() => {
      reads++;
      return Stream.make(new TextEncoder().encode('{"token":"secret"}'));
    });
    const request = new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json", "x-key": "secret" },
    });
    yield* serve(history, inspect, request, stream);
    const { request: observed } = yield* Fiber.join(pending);
    expect(reads).toBe(1);
    expect(observed.capture).toBe("off");
    expect(observed.headers["x-key"]).toBe("[redacted]");
    expect(JSON.stringify(yield* history.requests())).not.toContain("secret");
  }),
);

testEffect(
  "a pending request cannot populate a new check window",
  TestClock.layer(),
  Effect.gen(function* () {
    const history = yield* makeHistory;
    const reading = yield* Deferred.make<void>();
    const finish = yield* Deferred.make<void>();
    const counts = [0, 0];
    let observe = () => {
      counts[0] = 1;
    };
    const request = HttpServerRequest.fromWeb(new Request("http://localhost/"));
    const resolve: Resolve = () =>
      Effect.gen(function* () {
        yield* Deferred.succeed(reading, undefined);
        yield* Deferred.await(finish);
        return miss;
      });
    const pending = yield* Effect.forkChild(
      httpAdapter(resolve, history, () => observe).pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, request),
      ),
    );
    yield* Deferred.await(reading);
    yield* history.clear;
    observe = () => {
      counts[1] = 1;
    };
    yield* Deferred.succeed(finish, undefined);
    yield* Fiber.join(pending);
    expect(counts).toEqual([1, 0]);
    expect((yield* history.requests()).requests).toHaveLength(0);
  }),
);

testEffect(
  "an interrupted JSON comparison fails without leaving a pending upload",
  TestClock.layer(),
  Effect.gen(function* () {
    const checks = counters(
      Fixture.decode({
        version: 1,
        routes: [
          {
            method: "POST",
            path: "/",
            response: { status: 201 },
            expect: { maxRetries: 1, sameJson: true },
          },
        ],
      }),
      false,
      yield* Clock.Clock,
    );
    checks.register(0, "r1");
    const opened = yield* Deferred.make<void>();
    const request = HttpServerRequest.fromWeb(
      new Request("http://localhost/", { method: "POST" }),
    );
    Object.defineProperty(request, "stream", {
      value: Stream.fromEffect(
        Deferred.succeed(opened, undefined).pipe(Effect.andThen(Effect.never)),
      ),
    });
    const resolve: Resolve = (_, __, trace) => {
      if (trace) trace.ruleId = "r1";
      return Effect.succeed(miss);
    };
    const fiber = yield* Effect.forkChild(
      httpAdapter(resolve, undefined, () => checks.observe).pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, request),
      ),
    );
    yield* Deferred.await(opened);
    yield* Fiber.interrupt(fiber);
    const result = checks.report(0).checks[0];
    expect(result).not.toHaveProperty("pendingJson");
    expect(result).toMatchObject({
      passed: false,
      consistencyFailure: { attempt: 1, reason: "Invalid or unavailable JSON" },
    });
  }),
);
