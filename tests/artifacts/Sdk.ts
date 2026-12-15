import { afterAll, beforeAll } from "bun:test";
import { Context, Effect, FileSystem, Layer, ManagedRuntime } from "effect";
import { resolve, dirname } from "node:path";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { testEffect } from "../contracts/effect";
import { services } from "../../packages/platform-bun/src";
import {
  bun,
  run,
  install,
  checkPeers,
  typecheck,
  project,
  journeys,
  deadline,
} from "./Fixture";
import workspace from "../../package.json";

const node = Bun.spawnSync(["node", "-p", "process.execPath"])
  .stdout.toString()
  .trim();
assert(node);
const nodeEnv = { PATH: dirname(node) + ":/usr/bin:/bin" };

const examples = [
  {
    file: "consumer.mts",
    source: readFileSync("examples/consumer.mts", "utf8"),
    title: "consumer.mts",
  },
];
for (const page of [
  ...new Bun.Glob("apps/docs/src/pages/**/*.mdx").scanSync("."),
].sort()) {
  let index = 0;
  for (const [, source] of readFileSync(page, "utf8").matchAll(
    /^```ts\n([\s\S]*?)^```$/gm,
  )) {
    assert(source);
    examples.push({
      file: "example-" + examples.length + ".mts",
      source,
      title: page + " #" + ++index,
    });
  }
}
const shellExamples = [
  "plugins/stubd/skills/mock-http-api/SKILL.md",
  ...["terminal", "without-docker", "claude-code", "codex"].map(
    (name) => "apps/docs/src/pages/recipes/" + name + ".mdx",
  ),
];

class Consumer extends Context.Service<
  Consumer,
  { cwd: string; bin: string }
>()("artifact/Consumer") {
  static readonly layer = Layer.effect(
    Consumer,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* project("sdk");
      yield* fs.copyFile("dist/package/cli.js", resolve(cwd, "cli.mjs"));
      yield* run(["node", "cli.mjs", "--version"], cwd);
      for (const { file, source } of examples)
        yield* fs.writeFileString(resolve(cwd, file), source);
      yield* install(cwd, "effect@" + workspace.workspaces.catalog.effect);
      yield* checkPeers(cwd, []);
      return { cwd, bin: resolve(cwd, "node_modules/.bin") };
    }).pipe(Effect.timeout(deadline)),
  ).pipe(Layer.provideMerge(services));
}
// Acquire once at the suite boundary so failed setup produces a single report.
const runtime = ManagedRuntime.make(Consumer.layer);
const shared = Layer.effectContext(runtime.contextEffect);
beforeAll(async function installSdk() {
  await runtime.context();
}, deadline + 10000);
afterAll(() => runtime.dispose());
testEffect(
  "installed Node CLI journeys",
  shared,
  Effect.gen(function* () {
    const { bin } = yield* Consumer;
    yield* journeys(resolve(bin, "stubd"), {
      STUBD_TEST_PATH: nodeEnv.PATH,
      STUBD_VIA: "process",
    });
  }),
  deadline,
);

testEffect(
  "binary and SDK journeys",
  shared,
  Effect.gen(function* () {
    const { cwd } = yield* Consumer;
    yield* journeys("dist/stubd", { STUBD_CONSUMER: cwd, STUBD_VIA: "all" });
  }),
  deadline,
);
testEffect(
  "SDK types",
  shared,
  Effect.gen(function* () {
    const { cwd } = yield* Consumer;
    yield* typecheck(cwd, ...examples.map((e) => e.file));
  }),
  deadline,
);
testEffect(
  "Bun example",
  shared,
  Effect.gen(function* () {
    const { cwd } = yield* Consumer;
    yield* run([bun, "consumer.mts"], cwd);
  }),
  deadline,
);
for (const page of shellExamples) {
  testEffect(
    "shell " + page,
    shared,
    Effect.gen(function* () {
      const { bin } = yield* Consumer;
      const fs = yield* FileSystem.FileSystem;
      const source = yield* fs.readFileString(page);
      const snippet = /^```sh\n([\s\S]*?)^```$/m.exec(source)?.[1];
      assert(snippet, "Missing shell example in " + page);
      const dir = yield* fs.makeTempDirectoryScoped({
        prefix: "stubd-recipe-",
      });
      yield* fs.writeFileString(resolve(dir, "recipe.sh"), snippet);
      yield* run(["sh", "recipe.sh"], dir, { PATH: bin + ":" + nodeEnv.PATH });
    }),
    deadline,
  );
}
for (const { file, title } of examples) {
  testEffect(
    "node " + title,
    shared,
    Effect.gen(function* () {
      const { cwd } = yield* Consumer;
      yield* run([node, file], cwd, nodeEnv);
    }),
    deadline,
  );
}
