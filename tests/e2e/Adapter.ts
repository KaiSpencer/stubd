import { History, type HistoryIncomplete } from "../../packages/core/src/Model";
import { Schema, Context, Effect, Exit, Layer, Scope, Semaphore } from "effect";
import { realpathSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";
import { strictEqual } from "node:assert";
import type {
  Registration,
  RuleError,
  Method,
  ResponseOptions,
} from "../../packages/core/src/Model";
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

type Verb = Lowercase<Method>;
export interface Stub {
  readonly history: () => Effect.Effect<History, RuleError | HistoryIncomplete>;
  readonly route: (
    verb: Verb,
    path: string,
    response: ResponseOptions,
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
      route: (verb: Verb, path: string, response: ResponseOptions) =>
        Effect.promise(() => server[verb](path, response)),
      history: () => Effect.promise(() => server.history()),
      stop: () => stop,
    };
  }
  const { Stubd } = yield* Effect.promise<
    typeof import("../../packages/stubd/src/effect")
  >(() => import(entry("stubd/effect")));
  const server = yield* Stubd.make().pipe(Scope.provide(scope));
  return {
    route: (verb: Verb, path: string, response: ResponseOptions) =>
      server[verb](path, response),
    history: () => server.history(),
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
  const route = (verb: Verb, path: string, response: ResponseOptions) =>
    Effect.promise(async () => {
      const args = [verb, ":" + port + path, "--format", "json"];
      if (response.delayMs !== undefined)
        args.push("--delay-ms", String(response.delayMs));
      for (const step of response.next ?? [])
        args.push("--then", JSON.stringify(step));
      if (response.text !== undefined) args.push("--text", response.text);
      if (response.json !== undefined)
        args.push("--json", JSON.stringify(response.json));
      if (response.status !== undefined)
        args.push("--status", String(response.status));
      for (const [name, value] of Object.entries(response.headers ?? {}))
        args.push("--header", name + ": " + value);
      const result = registration(
        client
          ? toolSuccess(
              await client.call("stub", {
                port,
                path,
                method: verb.toUpperCase(),
                ...response,
              }),
            )
          : await cli.invoke(0, ...args),
      );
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
  const history = () =>
    gate.withPermit(
      Effect.promise(async () =>
        Schema.decodeUnknownSync(History)(
          client
            ? toolSuccess(await client.call("requests", { port }))
            : await cli.invoke(0, "requests", ":" + port, "--format", "json"),
        ),
      ),
    );
  return { route, stop, history };
});

export const driverLayer = (target: Target) =>
  Layer.effect(
    Driver,
    Effect.gen(function* () {
      if (target === "cli" || target === "mcp")
        return yield* processDriver(target);
      const api = yield* sdk(target);
      return Driver.of({
        route: (verb, path, response) =>
          api.route(verb, path, response).pipe(Effect.map(registration)),
        history: api.history,
        stop: api.stop,
      });
    }),
  );
