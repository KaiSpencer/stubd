import { Effect, FileSystem, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { resolve } from "node:path";
import sdk from "../../packages/stubd/package.json";
import workspace from "../../package.json";

export const deadline = 120_000;
export const bun = process.execPath;
// Bun declarations reference node:util types introduced after @types/node 24.
export const bunTypes = "@types/bun@" + workspace.devDependencies["@types/bun"];

class CommandFailed extends Schema.TaggedError<CommandFailed>()(
  "CommandFailed",
  {
    executable: Schema.String,
    status: Schema.Number,
  },
) {
  override get message() {
    return `${this.executable} exited with ${this.status}`;
  }
}

export const run = Effect.fn("Consumer.run")(function* (
  [executable, ...args]: [string, ...string[]],
  cwd: string,
  env?: Record<string, string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const status = yield* spawner.exitCode(
    ChildProcess.make(executable, args, {
      cwd,
      // Bun parallel workers set these even when launching unrelated runners.
      // Playwright refuses to run inside a Jest worker.
      env: {
        JEST_WORKER_ID: undefined,
        VITEST_WORKER_ID: undefined,
        BUN_TEST_WORKER_ID: undefined,
        ...env,
      },
      extendEnv: true,
      stdin: "ignore",
      stdout: "inherit",
      stderr: "inherit",
      forceKillAfter: "1 second",
    }),
  );
  if (status !== 0) return yield* new CommandFailed({ executable, status });
});

export const journeys = (bin: string, extra: Record<string, string> = {}) =>
  run(
    [
      bun,
      "test",
      "--preload",
      "./tests/e2e/Contract.ts",
      "--concurrent",
      "--max-concurrency=4",
      "./tests/journeys",
    ],
    process.cwd(),
    {
      STUBD_CHECK_COVERAGE: "1",
      STUBD_BIN: bin,
      ...extra,
    },
  );

export const install = (dir: string, ...packages: string[]) =>
  run(
    [
      "npm",
      "install",
      "--ignore-scripts",
      "--no-fund",
      "--no-audit",
      ...(process.env["STUBD_TEST_CHANNEL"] === "latest"
        ? []
        : ["--prefer-offline"]),
      resolve("dist/stubd.tgz"),
      packages.includes(bunTypes) ? "@types/node@26" : "@types/node@24",
      ...packages,
    ],
    dir,
  );

export const typecheck = (dir: string, ...files: string[]) =>
  run(
    [
      resolve("node_modules/.bin/tsc"),
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--types",
      files.includes("bun.test.mts") ? "node,bun" : "node",
      "--allowJs",
      "--checkJs",
      "--target",
      "esnext",
      "--module",
      "nodenext",
      ...files,
    ],
    dir,
  );

export const project = Effect.fn("Consumer.project")(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* fs.makeTempDirectoryScoped({
    prefix: "stubd-consumer-" + name + "-",
  });
  yield* fs.writeFileString(
    resolve(dir, "package.json"),
    '{"private":true,"type":"module"}',
  );
  return dir;
});

export const checkPeers = Effect.fn("Consumer.checkPeers")(function* (
  dir: string,
  packages: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  for (const name of Object.keys(sdk.peerDependencies)) {
    if (
      !packages.some((pkg) => pkg.startsWith(name + "@")) &&
      (yield* fs.exists(resolve(dir, "node_modules", name)))
    )
      return yield* Effect.fail(new UnexpectedPeer({ peer: name }));
  }
});

class UnexpectedPeer extends Schema.TaggedError<UnexpectedPeer>()(
  "UnexpectedPeer",
  { peer: Schema.String },
) {}
