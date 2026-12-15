import { Ajv2020 } from "ajv/dist/2020.js";
import { rejects } from "node:assert/strict";
import { expect, test } from "bun:test";
import { Cause, ConfigProvider, Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  Diagnostic,
  inspections,
  VerificationFailed,
  WaitTimeout,
  HistoryIncomplete,
  Disposal,
  OutcomeUnknown,
  ListenerUrl,
  operations,
  Failure,
  ListenFailed,
  PortInUse,
  RequestTimeout,
  ServerClosed,
  SessionUnavailable,
  decodeGet,
  diagnostic,
  Path,
} from "../../packages/core/src";
import { stub } from "../../packages/stubd/src";
import { DaemonClient } from "../../apps/cli/src/DaemonClient";
import * as Operations from "../../apps/cli/src/Operations";
import { classify } from "../../apps/cli/src/Failures";
import { bounded, timing } from "../../apps/cli/src/Timing";
import { tools } from "../../apps/cli/src/Mcp";
import { testEffect } from "./effect";

testEffect(
  "configured deadline interrupts the operation exactly once",
  Layer.merge(
    TestClock.layer(),
    ConfigProvider.layer(
      ConfigProvider.fromEnvRecord({ STUBD_REQUEST_MS: "37" }),
    ),
  ),
  Effect.gen(function* () {
    const { requestMs } = yield* timing;
    expect(requestMs).toBe(37);
    let finalizers = 0;
    const request = Effect.never.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          finalizers++;
        }),
      ),
      bounded(requestMs),
      Effect.flip,
    );
    const fiber = yield* Effect.forkChild(request, { startImmediately: true });
    yield* TestClock.adjust(36);
    expect(finalizers).toBe(0);
    yield* TestClock.adjust(1);
    expect((yield* Fiber.join(fiber))._tag).toBe("RequestTimeout");
    expect(finalizers).toBe(1);
  }),
);

test("defects are never classified as usage errors or reflected to callers", () => {
  const failure = classify(Cause.die(new Error("private data")));
  expect(failure?.code).toBe("INTERNAL_ERROR");
  expect(JSON.stringify(failure)).not.toContain("private data");
  expect(classify(Cause.interrupt())).toBeUndefined();
  expect(classify(Cause.fail(new RequestTimeout()))?.code).toBe(
    "REQUEST_TIMEOUT",
  );
});
test("typed errors round-trip over the wire with redacted, structured issues", () => {
  const bad = Effect.runSync(
    Effect.flip(
      decodeGet({
        port: 65536,
        path: "//hello",
        text: { private: "sensitive content" },
        extra: "secret",
      }),
    ),
  );
  const paths = bad.issues.map((i) => i.path.join("."));
  for (const field of ["port", "path", "text", "extra"])
    expect(paths).toContain(field);
  for (const failure of [
    bad,
    new RequestTimeout(),
    new OutcomeUnknown(),
    new VerificationFailed({ expected: 2, actual: 1 }),
    new WaitTimeout({ timeoutMs: 100 }),
    new HistoryIncomplete({ dropped: 1 }),
    new SessionUnavailable(),
    new ServerClosed(),
    new ListenFailed({ port: 80 }),
    new PortInUse({ port: 2222 }),
  ]) {
    const json = JSON.stringify(Schema.encodeSync(Failure)(failure));
    expect(json).not.toContain("sensitive content");
    expect(json).not.toContain("secret");
    const restored = Schema.decodeUnknownSync(Failure)(JSON.parse(json));
    expect(diagnostic(restored)).toEqual(diagnostic(failure));
    expect(Schema.is(Diagnostic)(diagnostic(restored))).toBeTrue();
  }
});
test("discovery advertises the exact path constraint enforced at runtime", () => {
  const get = tools.find((tool) => tool.name === "get");
  if (!get) throw new Error("Missing get tool");
  const schema = Schema.decodeUnknownSync(
    Schema.Struct({
      properties: Schema.Struct({
        path: Schema.Struct({ pattern: Schema.String }),
      }),
    }),
  )(get.inputSchema);
  const pattern = new RegExp(schema.properties.path.pattern, "u");
  for (const path of [
    "/",
    "/hello",
    "/a//b",
    "/%20",
    "//hello",
    "/a/..",
    "/a/.%2e",
    "/a b",
    "?x",
    "/a#b",
  ]) {
    expect(pattern.test(path), path).toBe(Schema.is(Path)(path));
  }
  expect(Schema.is(Path)("//hello")).toBeFalse();
});
test("JavaScript callers receive typed failures before accessing response fields", async () => {
  await using api = await stub();
  // @ts-expect-error exercise a real untyped caller
  await rejects(api.get("/", null), {
    _tag: "InvalidTarget",
  });
  await rejects(api.get("//hello", { text: "bad" }), {
    _tag: "InvalidTarget",
  });
  expect((await api.get("/hello", { text: "ok" })).action).toBe("created");
});

test("diagnostics and RPC errors preserve their variant contracts", () => {
  const conflict = diagnostic(new PortInUse({ port: 2222 }));
  expect(
    Schema.is(Diagnostic)({ ...conflict, code: "REQUEST_TIMEOUT" }),
  ).toBeFalse();
  expect(Schema.is(Diagnostic)({ ...conflict, port: undefined })).toBeFalse();
  expect(Schema.is(operations.get.error)(new SessionUnavailable())).toBeFalse();
  expect(Schema.is(operations.stop.error)(new ServerClosed())).toBeFalse();
});
test("listener URLs respect bound port and path constraints", () => {
  const valid = Schema.is(ListenerUrl);
  for (const tail of [
    "0",
    "99999",
    "65536/x",
    "80//x",
    "80/..",
    "80/a b",
    "80/a?b",
  ])
    expect(valid("http://127.0.0.1:" + tail), tail).toBeFalse();
  expect(valid("http://127.0.0.1:65535/hello")).toBeTrue();
});

testEffect(
  "application operations reject invalid commands before dispatch and preserve domain failures",
  Layer.succeed(DaemonClient)({
    inspect: {
      start: () => Effect.die("unexpected"),
      apply: () => Effect.die("unexpected"),
      reset: () => Effect.die("unexpected"),
      remove: () => Effect.die("unexpected"),
      export: () => Effect.die("unexpected"),

      list: () => Effect.die("unexpected"),
      check: () => Effect.die("unexpected"),
      rules: () => Effect.die("unexpected"),
      requests: () => Effect.die("unexpected"),
      verify: () => Effect.die("unexpected"),
      clear: () => Effect.die("unexpected"),
      capture: () => Effect.die("unexpected"),
      waitFor: () => Effect.die("unexpected"),
    },
    register: ({ port }) => Effect.fail(new PortInUse({ port })),
    stop: ({ port }) =>
      Effect.succeed(Disposal.make({ port, action: "absent" })),
  }),
  Effect.gen(function* () {
    expect(
      (yield* Effect.flip(Operations.get({ port: 80, path: "//x", text: "" })))
        ._tag,
    ).toBe("InvalidTarget");
    expect((yield* Effect.flip(Operations.stop({ port: 0 })))._tag).toBe(
      "InvalidTarget",
    );
    expect(
      (yield* Effect.flip(Operations.get({ port: 80, path: "/x", text: "" })))
        ._tag,
    ).toBe("PortInUse");
    expect(
      (yield* Effect.flip(
        Operations.definitions.verify.run({ port: 80, times: -1 }),
      ))._tag,
    ).toBe("InvalidTarget");
    expect((yield* Operations.stop({ port: 80 })).action).toBe("absent");
  }),
);

test("MCP discovery and decoding agree on methods, status, body and headers", () => {
  const tool = tools.find((t) => t.name === "stub");
  if (!tool) throw new Error("Missing stub tool");
  const validate = new Ajv2020({ strictTypes: false }).compile(
    tool.inputSchema,
  );
  const decode = Schema.decodeUnknownOption(operations.stub.payload);
  for (const method of [
    "GET",
    "HEAD",
    "POST",
    "PATCH",
    "PUT",
    "DELETE",
    "OPTIONS",
    "TRACE",
  ]) {
    for (const status of [
      undefined,
      199,
      200,
      204,
      205,
      304,
      429,
      599,
      600,
      200.5,
    ]) {
      for (const body of [
        {},
        { json: null },
        { text: "" },
        { text: "ok", json: false },
        { json: [1, { ok: true }] },
        { json: "hi" },
        { text: 2 },
      ]) {
        const input = {
          method,
          port: 0,
          path: "/",
          ...body,
          ...(status === undefined ? {} : { status }),
        };
        expect(validate(input), JSON.stringify(input)).toBe(
          decode(input, { onExcessProperty: "error" })._tag === "Some",
        );
      }
    }
  }
  for (const headers of [
    { "X-Item": "ok" },
    { "bad name": "v" },
    { "Content-Length": "123" },
    { "TRANSFER-Encoding": "chunked" },
    { "Content-Encoding": "gzip" },
    { "X-Item": "one\r\ntwo" },
    { "Content-Type": " \t " },
    { "Content-Type": "application/custom" },
    { X: false },
  ]) {
    const input = { method: "GET", port: 0, path: "/", json: null, headers };
    expect(validate(input), JSON.stringify(input)).toBe(
      decode(input, { onExcessProperty: "error" })._tag === "Some",
    );
  }
});

test("inspection discovery agrees with strict operation decoding", () => {
  const ajv = new Ajv2020();
  for (const [name, operation] of Object.entries(inspections)) {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error("Missing " + name);
    const validate = ajv.compile(tool.inputSchema);
    const decode = Schema.decodeUnknownOption(operation.payload);
    for (const input of [
      {},
      { port: 80 },
      { port: 0 },
      { port: 80, method: "GET", path: "/ok", matched: false },
      { port: 80, path: "/bad?query" },
      { port: 80, times: 0 },
      { port: 80, times: -1 },
      { port: 80, timeoutMs: 60000 },
      { port: 80, timeoutMs: 60001 },
      { port: 80, enabled: true },
      { extra: true },
    ]) {
      expect(validate(input), name + " " + JSON.stringify(input)).toBe(
        decode(input, { onExcessProperty: "error" })._tag === "Some",
      );
    }
  }
});

test("discovered request conditions agree with strict registration decoding", () => {
  const tool = tools.find((t) => t.name === "stub");
  if (!tool) throw new Error("Missing stub");
  const validate = new Ajv2020({ strictTypes: false }).compile(
    tool.inputSchema,
  );
  const decode = Schema.decodeUnknownOption(operations.stub.payload);
  for (const match of [
    { json: null },
    { jsonExact: false },
    { json: null, jsonExact: false },
    { query: { tag: ["blue", "red"] } },
    { query: { tag: [] } },
    { query: { tag: 42 } },
    { headers: { "X-Test": "ok" } },
    { headers: { "bad name": "no" } },
    { headers: { x: "\n" } },
    { priority: -1 },
    { priority: 0.1 },
    { unknown: true },
  ]) {
    const input = {
      port: 0,
      method: "POST",
      path: "/orders/:id",
      status: 201,
      match,
    };
    expect(validate(input), JSON.stringify(input)).toBe(
      decode(input, { onExcessProperty: "error" })._tag === "Some",
    );
  }
});

test("discovery validates expiry, delay and each sequence step", () => {
  const tool = tools.find((t) => t.name === "stub");
  if (!tool) throw new Error("Missing stub tool");
  const validate = new Ajv2020({ strictTypes: false }).compile(
    tool.inputSchema,
  );
  const decode = Schema.decodeUnknownOption(operations.stub.payload);
  const base = { path: "/", method: "GET", port: 0, status: 503 };
  for (const extra of [
    { ttlMs: 0 },
    { ttlMs: 50, port: 42 },
    { delayMs: 60001 },
    { next: [] },
    { next: [{ text: "x", status: 204 }] },
    { next: [{ json: 1 }], method: "HEAD" },
    { next: [{ status: 200, delayMs: -1 }] },
    { next: [{ status: 200, next: [] }] },
    { next: [{}] },
  ]) {
    const input = { ...base, ...extra };
    expect(validate(input), JSON.stringify(input)).toBeFalse();
    expect(decode(input, { onExcessProperty: "error" })._tag).toBe("None");
  }
  const input = {
    ...base,
    ttlMs: 10000,
    delayMs: 2,
    next: [{ json: null }, { status: 204 }],
  };
  expect(validate(input)).toBeTrue();
  expect(decode(input)._tag).toBe("Some");
});
