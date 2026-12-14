import { Context, Effect, Exit, Layer, Scope, Semaphore } from "effect";
import { realpathSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";
import { strictEqual } from "node:assert";
import type { Registration, RuleError } from "../../packages/core/src/Model";
import { mcp } from "../journeys/mcp";
import { ownDaemon } from "../journeys/daemon";
import { shell } from "../journeys/shell";
import { registration, disposal, toolSuccess } from "./Protocol";
import type { Target } from "./targets";

function entry(name: string) {
  const consumer = process.env["STUBD_CONSUMER"];
  if (!consumer)
    return name === "stubd"
      ? resolve("packages/stubd/src/index.ts")
      : resolve("packages/stubd/src/effect.ts");
  const file = realpathSync(Bun.resolveSync(name, consumer));
  if (
    !file.startsWith(
      resolve(realpathSync(consumer), "node_modules/stubd") + sep,
    )
  )
    throw new Error("Unexpected SDK entry " + file);
  return file;
}

export interface Stub {
  readonly get: (
    path: string,
    text: string,
  ) => Effect.Effect<Registration, RuleError>;
  readonly stop: () => Effect.Effect<void>;
}
export class Driver extends Context.Service<Driver, Stub>()("tests/Driver") {}

const sdk = Effect.fn("Driver.sdk")(function* (target: "js" | "effect") {
  const scope = yield* Scope.make();
  const stop = Scope.close(scope, Exit.void);
  yield* Effect.addFinalizer(() => stop);
  if (target === "js") {
    const { stub } = yield* Effect.promise<
      typeof import("../../packages/stubd/src")
    >(() => import(entry("stubd")));
    const server = yield* Effect.acquireRelease(
      Effect.promise(() => stub()),
      (s) => Effect.promise(() => s.close()),
    ).pipe(Scope.provide(scope));
    return {
      get: (path: string, text: string) =>
        Effect.promise(() => server.get(path, { text })),
      stop: () => stop,
    };
  }
  const { Stubd } = yield* Effect.promise<
    typeof import("../../packages/stubd/src/effect")
  >(() => import(entry("stubd/effect")));
  const server = yield* Stubd.make().pipe(Scope.provide(scope));
  return {
    get: (path: string, text: string) => server.get(path, { text }),
    stop: () => stop,
  };
});

const processDriver = Effect.fn("Driver.process")(function* (
  via: "cli" | "mcp",
) {
  const cwd = yield* Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(resolve(tmpdir(), "stubd-contract-"))),
    (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
  );
  const cli = shell({ STUBD_IDLE_MS: "60000" }, cwd);
  yield* Effect.acquireRelease(
    Effect.promise(() => ownDaemon(cli)),
    (handle) => Effect.promise(() => handle[Symbol.asyncDispose]()),
  );
  yield* Effect.addFinalizer(() => Effect.promise(cli.cancel));
  const client =
    via === "mcp"
      ? yield* Effect.acquireRelease(
          Effect.sync(() => mcp(cli)),
          (c) => Effect.promise(c.close),
        )
      : undefined;
  if (client) yield* Effect.promise(client.initialize);
  // Port zero allocates on every invocation. Serialize initial registration
  // and protect the single stdio request/reply stream without retrying it.
  const gate = yield* Semaphore.make(1);
  let port = 0;
  const get = (path: string, text: string) =>
    Effect.promise(async () => {
      const result = client
        ? registration(
            toolSuccess(await client.call("get", { port, path, text })),
          )
        : await cli.get(port, path, text);
      if (port) strictEqual(result.port, port);
      port = result.port;
      return result;
    }).pipe((operation) => gate.withPermit(operation));
  const stop = () =>
    Effect.promise(async () => {
      if (!port)
        throw new Error("Register a route before stopping its listener");
      const result = client
        ? disposal(toolSuccess(await client.call("stop", { port })))
        : await cli.stop(port);
      strictEqual(result.port, port);
      strictEqual(result.action, "stopped");
    }).pipe((operation) => gate.withPermit(operation));
  return { get, stop };
});

export const driverLayer = (target: Target) =>
  Layer.effect(
    Driver,
    Effect.gen(function* () {
      if (target === "cli" || target === "mcp")
        return yield* processDriver(target);
      const api = yield* sdk(target);
      return Driver.of({
        get: (path, text) => api.get(path, text).pipe(Effect.map(registration)),
        stop: api.stop,
      });
    }),
  );
