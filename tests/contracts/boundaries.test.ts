import { expect, test } from "bun:test";
import { Cause, ConfigProvider, Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  Diagnostic,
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
  expect(bad.issues.map((i) => i.path.join("."))).toEqual(
    expect.arrayContaining(["port", "path", "text", "extra"]),
  );
  for (const failure of [
    bad,
    new RequestTimeout(),
    new OutcomeUnknown(),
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
  const get = tools.find((tool) => tool.name === "get")!;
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
  await expect(api.get("/", null)).rejects.toMatchObject({
    _tag: "InvalidTarget",
  });
  await expect(api.get("//hello", { text: "bad" })).rejects.toMatchObject({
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
    expect((yield* Operations.stop({ port: 80 })).action).toBe("absent");
  }),
);

test("stub discovery describes methods, status limits, bodies and header constraints", () => {
  const stubTool = tools.find((t) => t.name === "stub")!;
  expect(stubTool.inputSchema).toMatchObject({
    required: ["port", "path", "method"],
    properties: {
      method: {
        enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
      },
      status: { type: "integer", minimum: 200, maximum: 599 },
      text: { type: "string" },
      json: {},
    },
    allOf: [
      {
        oneOf: [
          { required: ["status"] },
          {
            properties: {
              status: { not: { enum: [204, 205, 304] } },
              method: { not: { const: "HEAD" } },
            },
          },
        ],
      },
    ],
  });
  const {
    properties: { headers },
  } = Schema.decodeUnknownSync(
    Schema.Struct({
      properties: Schema.Struct({
        headers: Schema.Struct({
          propertyNames: Schema.Struct({
            pattern: Schema.String,
            not: Schema.Struct({ pattern: Schema.String }),
          }),
          additionalProperties: Schema.Struct({ pattern: Schema.String }),
        }),
      }),
    }),
  )(stubTool.inputSchema);
  const allowed = new RegExp(headers.propertyNames.pattern, "u");
  const blocked = new RegExp(headers.propertyNames.not.pattern, "u");
  const value = new RegExp(headers.additionalProperties.pattern, "u");
  for (const [key, v] of [
    ["X-Item", "ok"],
    ["bad name", "v"],
    ["Content-Length", "123"],
    ["TRANSFER-Encoding", "chunked"],
    ["X-Item", "one\r\ntwo"],
  ] as const) {
    const input = {
      port: 0,
      path: "/",
      method: "GET",
      json: null,
      headers: { [key]: v },
    };
    expect(allowed.test(key) && !blocked.test(key) && value.test(v)).toBe(
      Schema.is(operations.stub.payload)(input),
    );
  }
});
