import { mkdtempDisposableSync, existsSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import sdk from "../packages/stubd/package.json";
import workspace from "../package.json";
import assert from "node:assert/strict";

const bun = process.execPath;
const run = (
  cmd: string[],
  cwd = process.cwd(),
  env: Record<string, string> = {},
) => {
  console.log(
    "$",
    cmd.map((s) => (s === bun ? "bun" : s)).join(" "),
    env["STUBD_BIN"] ?? "",
  );
  const p = Bun.spawnSync(cmd, {
    cwd,
    env: { ...process.env, ...env },
    stdout: "inherit",
    stderr: "inherit",
  });
  assert.equal(p.exitCode, 0, cmd.join(" "));
};

const journeys = (bin: string, extra: Record<string, string> = {}) =>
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

const [mode, channel = "pinned", selected] = process.argv.slice(2);
assert(!mode || mode === "--integrations");
assert(
  ["pinned", "minimum", "latest"].includes(channel),
  "Unknown version channel",
);
assert(
  !selected || selected === "vitest" || selected === "playwright",
  "Unknown runner",
);

const install = (dir: string, ...packages: string[]) =>
  run(
    [
      "npm",
      "install",
      "--ignore-scripts",
      "--no-fund",
      "--no-audit",
      ...(channel === "latest" ? [] : ["--prefer-offline"]),
      resolve("dist/stubd.tgz"),
      "@types/node@24",
      ...packages,
    ],
    dir,
  );
const typecheck = (dir: string, ...files: string[]) =>
  run(
    [
      resolve("node_modules/.bin/tsc"),
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--types",
      "node",
      "--target",
      "esnext",
      "--module",
      "nodenext",
      ...files,
    ],
    dir,
  );

function peer(name: keyof typeof sdk.peerDependencies) {
  const range = sdk.peerDependencies[name];
  const version =
    channel === "pinned"
      ? workspace.devDependencies[name]
      : channel === "minimum"
        ? range.replace(/^\^/, "")
        : range;
  return name + "@" + version;
}

// Sibling projects keep optional peers isolated from each other and the SDK.
using root = mkdtempDisposableSync(resolve(tmpdir(), "stubd-consumer-"));
async function consumer(name: string) {
  const dir = resolve(root.path, name);
  await Bun.write(
    resolve(dir, "package.json"),
    '{"private":true,"type":"module"}',
  );
  return dir;
}

for (const [name, pkg, file, recipe] of [
  ["vitest", "vitest", "vitest.test.mts", "orders.test.mjs"],
  ["playwright", "@playwright/test", "playwright.spec.mts", "stock.spec.mjs"],
] as const) {
  if (selected && selected !== name) continue;
  const dir = await consumer(name);
  install(dir, peer(pkg));
  const other = name === "vitest" ? "@playwright/test" : "vitest";
  assert(
    !existsSync(resolve(dir, "node_modules", other)),
    "Unexpected peer " + other,
  );
  copyFileSync("tests/integrations/" + file, resolve(dir, file));
  typecheck(dir, file);

  const page = await Bun.file(
    "apps/docs/src/pages/recipes/" + name + ".mdx",
  ).text();
  const snippet = /^```js\n([\s\S]*?)^```$/m.exec(page)?.[1];
  assert(snippet, "Missing recipe for " + name);
  await Bun.write(resolve(dir, recipe), snippet);

  const bin = resolve(dir, "node_modules/.bin", name);
  run([bin, "--version"], dir);
  if (name === "vitest") run([bin, "run"], dir);
  else {
    run([bin, "install", "chromium", "--only-shell"], dir);
    run([bin, "test", "--fully-parallel", "--workers=2"], dir);
  }
}

if (!selected) {
  // Check the public matcher types in a project that uses both runners.
  const dir = resolve(root.path, "playwright");
  install(dir, peer("vitest"));
  copyFileSync(
    "tests/integrations/vitest.test.mts",
    resolve(dir, "vitest.test.mts"),
  );
  typecheck(dir, "vitest.test.mts", "playwright.spec.mts");
}

if (!mode) {
  const cwd = await consumer("sdk");
  // Catch accidental external imports before installing the SDK dependencies.
  copyFileSync("dist/package/cli.js", resolve(cwd, "cli.mjs"));
  run(["node", "cli.mjs", "--version"], cwd);
  // Exercise the exact snippets readers copy against the installed tarball.
  const examples = ["consumer.mts"];
  const shellExamples = [
    "plugins/stubd/skills/mock-http-api/SKILL.md",
    ...["terminal", "without-docker", "claude-code", "codex"].map(
      (name) => "apps/docs/src/pages/recipes/" + name + ".mdx",
    ),
  ];
  for (const page of new Bun.Glob("apps/docs/src/pages/**/*.mdx").scanSync(
    ".",
  )) {
    const source = await Bun.file(page).text();
    for (const [, snippet] of source.matchAll(/^```ts\n([\s\S]*?)^```$/gm)) {
      const file = `example-${examples.length}.mts`;
      assert(snippet, `Empty TypeScript example in ${page}`);
      await Bun.write(resolve(cwd, file), snippet);
      examples.push(file);
    }
  }
  copyFileSync("examples/consumer.mts", resolve(cwd, "consumer.mts"));
  install(cwd, "effect@" + workspace.workspaces.catalog.effect);
  typecheck(cwd, ...examples);
  journeys("dist/stubd", { STUBD_CONSUMER: cwd, STUBD_VIA: "all" });
  run([bun, "consumer.mts"], cwd);
  const node = Bun.spawnSync(["node", "-p", "process.execPath"])
    .stdout.toString()
    .trim();
  const nodeEnv = { PATH: dirname(node) + ":/usr/bin:/bin" };
  for (const example of examples) run([node, example], cwd, nodeEnv);
  const binDir = resolve(cwd, "node_modules/.bin");
  for (const page of shellExamples) {
    const source = await Bun.file(page).text();
    const snippet = /^```sh\n([\s\S]*?)^```$/m.exec(source)?.[1];
    assert(snippet, "Missing shell example in " + page);
    const file = resolve(cwd, "recipe.sh");
    await Bun.write(file, snippet);
    run(["sh", file], cwd, { PATH: binDir + ":" + nodeEnv.PATH });
  }
  for (const name of Object.keys(sdk.peerDependencies)) {
    assert(
      !existsSync(resolve(cwd, "node_modules", name)),
      name + " installed without opting in",
    );
  }
  journeys(resolve(cwd, "node_modules/.bin/stubd"), {
    STUBD_TEST_PATH: nodeEnv.PATH,
    STUBD_VIA: "process",
  });
}
