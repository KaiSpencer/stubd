import { afterAll, expect } from "bun:test";
import { Effect, Exit, Layer, type Scope } from "effect";
import { testEffect } from "../contracts/effect";
import { closed } from "../contracts/http";
import { Driver, driverLayer, type Stub } from "./Adapter";
import {
  checkCoverage,
  expand,
  select,
  type Via,
  type Target,
} from "./targets";

function fixture(driver: Stub, trace: string[]) {
  let origin = "";
  function listener() {
    if (!origin)
      throw new Error("Register a route before probing its listener");
    return origin;
  }
  const stub: Stub & {
    get: (path: string, text: string) => ReturnType<Stub["route"]>;
  } = {
    history: driver.history,
    get: (path, text) => stub.route("get", path, { text }),
    route: Effect.fn("stub.route")(function* (verb, path, response) {
      trace.push("Register " + verb + " " + path);
      const result = yield* driver.route(verb, path, response);
      origin ||= "http://127.0.0.1:" + result.port;
      expect(String(result.url)).toBe(origin + path);
      return result;
    }),
    stop: Effect.fn("stub.stop")(function* () {
      trace.push("Stop the listener");
      yield* driver.stop();
    }),
  };
  const request = (method: string, path: string, payload?: string) => ({
    expect: Effect.fn("http.request.expect")(function* (
      status: number,
      body?: string,
    ) {
      if (!path.startsWith("/"))
        throw new Error("Expected a path starting with /");
      const url = listener() + path;
      trace.push(method + " " + path + " expecting HTTP " + status);
      const { reply, text } = yield* Effect.promise(async (signal) => {
        const reply = await fetch(url, {
          method,
          signal,
          redirect: "manual",
          ...(payload === undefined ? {} : { body: payload }),
        });
        return { reply, text: await reply.text() };
      }).pipe(Effect.timeout("3 seconds"));
      expect(reply.status).toBe(status);
      if (body !== undefined) expect(text).toBe(body);
      return reply.headers;
    }),
  });
  const expectClosed = Effect.fn("http.expectClosed")(function* () {
    trace.push("Check that the port refuses connections");
    yield* Effect.promise(() => closed(listener()));
  });
  return {
    stub,
    http: {
      request,
      get: (path: string) => request("GET", path),
      expectClosed,
    },
  };
}

const selected = select(process.env["STUBD_VIA"] ?? "all");
const rows = new Map<string, Partial<Record<Target, string>>>();
const names = new Set<string>();
export function e2e(
  name: string,
  options: {
    via: Via;
    test: (
      context: ReturnType<typeof fixture>,
    ) => Effect.fn.Return<void, unknown, Scope.Scope>;
  },
) {
  if (names.has(name)) throw new Error("Duplicate contract " + name);
  names.add(name);
  const row: Partial<Record<Target, string>> = {};
  const expected = expand(options.via).filter((target) =>
    selected.includes(target),
  );
  if (!expected.length) return;
  for (const target of expected) row[target] = "pending";
  rows.set(name, row);
  for (const target of expected) {
    testEffect(
      name + " [" + target + "]",
      Layer.empty,
      Effect.suspend(() => {
        const start = performance.now();
        const trace: string[] = [];
        return Effect.gen(function* () {
          const driver = yield* Driver;
          yield* options.test(fixture(driver, trace));
          if (!trace.length)
            throw new Error(
              "Empty contract. Use yield* to execute each Effect.",
            );
        }).pipe(
          Effect.provide(driverLayer(target)),
          Effect.onExit((exit) =>
            Effect.sync(() => {
              row[target] = Exit.isSuccess(exit)
                ? Math.round(performance.now() - start) + "ms"
                : "FAIL";
              if (Exit.isFailure(exit))
                console.error(
                  name + " [" + target + "]",
                  ...trace.map((line) => "\n  " + line),
                );
            }),
          ),
        );
      }),
      10000,
    );
  }
}

// The built runs preload this module once, so afterAll covers every file.
// Leave ordinary bun test -t and single-file development runs filterable.
if (process.env["STUBD_CHECK_COVERAGE"] === "1")
  afterAll(() => {
    if (process.env["STUBD_REPORT"] === "parity")
      console.table(
        [...rows].map(([contract, row]) => ({
          contract,
          ...Object.fromEntries(selected.map((t) => [t, row[t] ?? "—"])),
        })),
      );
    checkCoverage(selected, rows);
  });
