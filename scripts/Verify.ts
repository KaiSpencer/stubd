import { mkdtempSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import workspace from "../package.json";
import assert from "node:assert/strict";

const bun = process.execPath;
const dry = process.argv.includes("--dry-run");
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
  if (dry) return;
  const p = Bun.spawnSync(cmd, {
    cwd,
    env: { ...process.env, ...env },
    stdout: "inherit",
    stderr: "inherit",
  });
  assert.equal(p.exitCode, 0, cmd.join(" "));
};
const stage =
  process.argv.find((arg) => arg.startsWith("--stage="))?.slice(8) ?? "all";
assert(
  ["all", "quality", "types", "docs", "tests", "artifacts"].includes(stage),
  "Unknown verification stage",
);

if (stage === "all" || stage === "quality") {
  const files = [
    "packages",
    "apps",
    "tests",
    "scripts",
    "benchmarks",
    "examples",
  ];
  run([
    bun,
    "fmt",
    "--check",
    ...files,
    "package.json",
    "tsconfig.json",
    "tsconfig.base.json",
    ".vscode/settings.json",
  ]);
  run([bun, "lint", "--type-aware", "--max-warnings=0", ...files]);
}
if (stage === "all" || stage === "quality" || stage === "types") {
  run([bun, "run", "check:effect"]);
  for (const project of new Bun.Glob(
    "{apps,packages}/*/tsconfig.json",
  ).scanSync("."))
    run([bun, "check", "-p", project]);
}
if (
  stage === "all" ||
  stage === "docs" ||
  ((stage === "quality" || stage === "types") &&
    !process.argv.includes("--skip-docs"))
) {
  run([bun, "run", "docs:build"]);
  if (!dry) {
    const site = "https://stubd.vercel.app";
    const output = "apps/docs/dist/public/";
    assert.deepEqual(
      await Bun.file(output + "schemas/v1.json").json(),
      await Bun.file("apps/docs/public/schemas/v1.json").json(),
    );
    const sitemap = await Bun.file(output + "sitemap.xml").text();
    const index = await Bun.file(output + "llms.txt").text();
    assert(
      (await Bun.file(output + "robots.txt").text()).includes(
        "Sitemap: " + site + "/sitemap.xml",
      ),
    );
    for (const page of new Bun.Glob("{recipes,compare}/*.mdx").scanSync(
      "apps/docs/src/pages",
    )) {
      const route = "/" + page.slice(0, -4);
      assert(sitemap.includes("<loc>" + site + route + "</loc>"), route);
      assert(
        index.includes("(" + route + ".md)") ||
          index.includes("(" + site + route + ".md)"),
        route,
      );
    }
  }
}
if (stage === "all" || stage === "tests") run([bun, "test", "./tests"]);
if (stage !== "all" && stage !== "artifacts") process.exit(0);
if (process.argv.includes("--changed")) {
  const changes = Bun.spawnSync([
    "git",
    "status",
    "--porcelain",
    "--untracked-files=all",
  ]);
  assert.equal(changes.exitCode, 0);
  const paths = changes.stdout
    .toString()
    .trimEnd()
    .split("\n")
    .map((line) => line.slice(3));
  if (
    paths.length &&
    paths.every(
      (path) => path.endsWith(".md") || path.startsWith("tests/contracts/"),
    )
  )
    process.exit(0);
}
run([bun, "scripts/Build.ts"]);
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

// Install outside the workspace. Missing exports or private dependencies must fail.
const cwd = mkdtempSync(resolve(tmpdir(), "stubd-consumer-"));
try {
  await Bun.write(
    resolve(cwd, "package.json"),
    '{"private":true,"type":"module"}',
  );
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
  run(
    [
      "npm",
      "install",
      "--ignore-scripts",
      "--prefer-offline",
      "--no-fund",
      "--no-audit",
      resolve("dist/stubd.tgz"),
      "@types/node@24",
      "effect@" + workspace.workspaces.catalog.effect,
    ],
    cwd,
  );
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

      ...examples,
    ],
    cwd,
  );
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
  // Keep framework dependencies out of the SDK declaration check.
  run(
    [
      "npm",
      "install",
      "--ignore-scripts",
      "--no-fund",
      "--no-audit",
      "@playwright/test@1.66.0",
      "vitest@5.1.2",
    ],
    cwd,
  );
  for (const [name, file] of [
    ["playwright", "stock.spec.mjs"],
    ["vitest", "orders.test.mjs"],
  ] as const) {
    const source = await Bun.file(
      "apps/docs/src/pages/recipes/" + name + ".mdx",
    ).text();
    const snippet = /^```js\n([\s\S]*?)^```$/m.exec(source)?.[1];
    assert(snippet, "Missing example for " + name);
    await Bun.write(resolve(cwd, file), snippet);
    run(
      [resolve(binDir, name), name === "vitest" ? "run" : "test", file],
      cwd,
      nodeEnv,
    );
  }
  journeys(resolve(cwd, "node_modules/.bin/stubd"), {
    STUBD_TEST_PATH: nodeEnv.PATH,
    STUBD_VIA: "process",
  });
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
