import { expect, test } from "bun:test";
import { Cause, ConfigProvider, Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  Diagnostic,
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
