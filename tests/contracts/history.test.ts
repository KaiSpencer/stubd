import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { stub } from "stubd";
import { makeHistory } from "../../packages/runtime/src/History";
import { testEffect } from "./effect";

test("a listener records matches, explicit 404s and misses without secrets", async () => {
  await using api = await stub();
  await using other = await stub();
  const { url } = await api.post("/orders", { status: 404 });
  const request = {
    method: "POST",
    headers: {
      Authorization: "private",
      Cookie: "private",
      "X-Api-Key": "private",
      "Content-Type": "application/json",
    },
    body: '{"private":true}',
  };
  await fetch(url + "?token=private", request);
  await fetch(url);
  const rows = await api.requests();
  expect(JSON.stringify(rows)).not.toContain("private");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    method: "POST",
    path: "/orders",
    matched: true,
    status: 404,
    capture: "off",
    headers: {
      authorization: "[redacted]",
      cookie: "[redacted]",
      "x-api-key": "[redacted]",
    },
  });
  expect(await api.requests({ matched: false })).toEqual(rows.slice(1));
  expect(await other.requests()).toEqual([]);
  await api.verify({ path: "/orders", method: "POST", times: 1 });
  await api.verify({ path: "/other", times: 0 });
  await rejects(api.verify({ times: 1 }), {
    _tag: "VerificationFailed",
    actual: 2,
    expected: 1,
  });
  await rejects(api.verify({ times: -1 }), { _tag: "InvalidTarget" });
  await rejects(api.requests({ path: "/bad?query" }), {
    _tag: "InvalidTarget",
  });
  await rejects(api.waitFor({ timeoutMs: 0 }), { _tag: "InvalidTarget" });
  await api.post("/orders", { status: 201 });
  expect((await api.rules()).rules).toMatchObject([
    { method: "POST", path: "/orders", status: 201 },
  ]);
  expect((await api.clear()).count).toBe(2);
  await api.capture(true);
  const pending = api.waitFor({ method: "POST", matched: true });
  expect((await fetch(url, request)).status).toBe(201);
  expect((await pending).body).toEqual({ private: true });
  expect((await api.waitFor()).status).toBe(201);
  await fetch(url, { method: "POST", body: "x".repeat(16385) });
  await fetch(url, { method: "POST", body: "plain" });
  const deep = "[".repeat(65) + "0" + "]".repeat(65);
  expect((await fetch(url, { ...request, body: deep })).status).toBe(201);
  await api.capture(false);
  await fetch(url, request);
  const history = await api.history();
  expect(history.capturing).toBeFalse();
  expect(history.requests.map((r) => r.capture)).toEqual([
    "captured",
    "too-large",
    "captured",
    "captured",
    "off",
  ]);
  expect(history.requests[2]?.body).toBe("plain");
  expect(history.requests[3]?.body).toBe(deep);
  expect(history.requests[4]?.body).toBeUndefined();
  const waiting = rejects(api.waitFor({ path: "/never" }), {
    _tag: "ServerClosed",
  });
  await api.close();
  await waiting;
  await rejects(api.requests(), { _tag: "ServerClosed" });
});

testEffect(
  "bounded history rejects incomplete counts and fences in-flight uploads",
  TestClock.layer(),
  Effect.gen(function* () {
    const h = yield* makeHistory;
    const data = {
      method: "GET",
      path: "/",
      headers: {},
      headersTruncated: false,
      status: 200,
      matched: true,
      capture: "off",
    } as const;
    const old = yield* h.begin;
    for (let i = 0; i < 101; i++) yield* (yield* h.begin).append(data);
    const snapshot = yield* h.requests();
    expect(snapshot.requests).toHaveLength(100);
    expect(snapshot.requests[0]?.id).toBe(2);
    expect(snapshot.dropped).toBe(1);
    expect((yield* Effect.flip(h.verify({ times: 100 })))._tag).toBe(
      "HistoryIncomplete",
    );
    yield* h.clear;
    yield* old.append(data);
    yield* h.verify({ times: 0 });
    const timeout = yield* Effect.forkChild(
      Effect.flip(h.waitFor({ timeoutMs: 20 })),
      { startImmediately: true },
    );
    yield* TestClock.adjust(20);
    expect((yield* Fiber.join(timeout))._tag).toBe("WaitTimeout");
    const cancelled = yield* Effect.forkChild(h.waitFor(), {
      startImmediately: true,
    });
    yield* Fiber.interrupt(cancelled);
    const active = yield* Effect.forkChild(h.waitFor(), {
      startImmediately: true,
    });
    yield* (yield* h.begin).append(data);
    expect((yield* Fiber.join(active)).request.id).toBe(102);
  }),
);

testEffect(
  "body demand follows pending filters across clear, interruption and live matches",
  TestClock.layer(),
  Effect.gen(function* () {
    const h = yield* makeHistory;
    const row = {
      method: "POST",
      path: "/orders/1",
      headers: {},
      headersTruncated: false,
      status: 200,
      matched: true,
      capture: "off",
    } as const;
    const filter = {
      path: "/orders/:id",
      headers: { "X-Key": " value " },
      query: { tag: ["b", "a"] },
      jsonExact: null,
    };
    const fields = {
      headers: { "x-key": "value" },
      query: [
        ["tag", "a"],
        ["tag", "b"],
      ],
    } as const;
    const old = yield* h.begin;
    yield* old.append(row);
    expect((yield* h.requests(filter)).requests).toHaveLength(0);
    expect((yield* Effect.flip(h.requests({ query: filter.query })))._tag).toBe(
      "HistoryIncomplete",
    );
    const pending = yield* Effect.forkChild(h.waitFor(filter), {
      startImmediately: true,
    });
    const other = yield* Effect.forkChild(h.waitFor({ json: false }), {
      startImmediately: true,
    });
    expect(old.requiresBody(row, row)).toBeTrue();
    yield* Fiber.interrupt(other);
    expect(old.requiresBody(row, row)).toBeFalse();
    yield* h.clear;
    const current = yield* h.begin;
    expect(current.requiresBody({ ...row, path: "/" }, fields)).toBeFalse();
    expect(current.requiresBody(row, { ...fields, headers: {} })).toBeFalse();
    expect(
      current.requiresBody(row, { ...fields, query: [["tag", "a"]] }),
    ).toBeFalse();
    expect(current.requiresBody(row, fields)).toBeTrue();
    const live = { ...fields, bodyKnown: true, json: null };
    yield* old.append(row, live);
    yield* current.append(row, { ...live, json: false });
    yield* (yield* h.begin).append(row, live);
    const { request } = yield* Fiber.join(pending);
    expect(request.id).toBe(3);
    expect(request.body).toBeUndefined();
    expect(current.requiresBody(row, fields)).toBeFalse();
  }),
);

testEffect(
  "waitFor skips unknown evidence and returns the earliest retained match",
  TestClock.layer(),
  Effect.gen(function* () {
    const h = yield* makeHistory;
    const row = {
      method: "POST",
      path: "/orders",
      headers: { "x-key": "value" },
      headersTruncated: false,
      status: 200,
      matched: true,
      explanations: ["matched"],
    } as const;
    yield* (yield* h.begin).append({ ...row, capture: "off" });
    for (const id of [1, 2])
      yield* (yield* h.begin).append({
        ...row,
        capture: "captured",
        validJson: true,
        body: { id, ok: true },
      });
    const filter = { headers: { "X-Key": "value" }, json: { ok: true } };
    const first = yield* h.waitFor(filter);
    expect(first.request.id).toBe(2);
    expect(first.request.explanations).toBeUndefined();
    expect(
      (yield* h.waitFor({ ...filter, explain: true })).request.explanations,
    ).toEqual(["matched"]);
  }),
);
