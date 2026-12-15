import { mkdtempSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import workspace from "../package.json";
import assert from "node:assert/strict";

const bun = process.execPath;
// Nested verification fixtures must not inherit the outer report directory.
const reports = process.env["STUBD_JUNIT_DIR"];
delete process.env["STUBD_JUNIT_DIR"];

const run = (
  cmd: string[],
  cwd = process.cwd(),
  env: Record<string, string> = {},
  suite?: string,
) => {
  console.log(
    "$",
    cmd.map((s) => (s === bun ? "bun" : s)).join(" "),
    env["STUBD_BIN"] ?? "",
  );
  const report = reports && suite;
  if (report) {
    const directory = mkdtempSync(resolve(reports, suite + "-"));
    cmd = [
      ...cmd,
      "--reporter=junit",
      "--reporter-outfile=" + resolve(directory, "raw.xml"),
    ];
  }
  const p = Bun.spawnSync(cmd, {
    cwd,
    env: { ...process.env, ...env },
    stdout: report ? "ignore" : "inherit",
    stderr: report ? "ignore" : "inherit",
  });
  if (p.exitCode !== 0) process.exit(p.exitCode || 1);
};
const stage =
  process.argv.find((arg) => arg.startsWith("--stage="))?.slice(8) ?? "all";
assert(
  ["all", "quality", "types", "docs", "unit", "tests", "artifacts"].includes(
    stage,
  ),
  "Unknown verification stage",
);

const base = process.argv.find((arg) => arg.startsWith("--base="))?.slice(7);
const changed = process.argv.includes("--changed") && stage === "all";
assert(
  base === undefined || changed,
  "--base requires verify:changed without a specific stage",
);

function plan() {
  if (changed) {
    console.log(
      "Checking",
      base === undefined
        ? "local changes"
        : `changes since the merge base with ${base} plus local changes`,
    );
    const result = Bun.spawnSync(
      [
        "bash",
        resolve(import.meta.dir, "../.github/scripts/plan.sh"),
        "--local",
        ...(base === undefined ? [] : [base]),
      ],
      { stderr: "inherit" },
    );
    assert.equal(result.exitCode, 0, "Could not select verification checks");
    return result.stdout.toString().split("\n").filter(Boolean);
  }
  if (stage === "all") return ["quality", "docs", "tests", "artifacts"];
  if (
    (stage === "quality" || stage === "types") &&
    !process.argv.includes("--skip-docs")
  )
    return [stage, "docs"];
  return [stage];
}

const checks = new Set(plan());
if (checks.delete("workflows")) console.log("CI also validates workflows");
console.log("Selected checks:", [...checks].join(", ") || "none");
if (process.argv.includes("--dry-run")) process.exit(0);

if (checks.has("quality")) {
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
if (checks.has("quality") || checks.has("types")) {
  run([bun, "run", "check:effect"]);
  for (const project of new Bun.Glob(
    "{apps,packages}/*/tsconfig.json",
  ).scanSync("."))
    run([bun, "check", "-p", project]);
}
if (checks.has("docs")) {
  run([bun, "run", "docs:build"]);
  const site = "https://stubd.vercel.app";
  const output = "apps/docs/dist/public/";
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
const journeyArgs = ["--concurrent", "--max-concurrency=4", "./tests/journeys"];
if (checks.has("tests") || checks.has("unit")) {
  // CLI ignores replace bunfig.toml's list. Keep new suites serial by default.
  run(
    [
      bun,
      "test",
      "--path-ignore-patterns=**/repos/**",
      "--path-ignore-patterns=**/dist/**",
      "--path-ignore-patterns=tests/journeys/**",
      "./tests",
    ],
    process.cwd(),
    {},
    "source",
  );
  if (checks.has("tests"))
    run([bun, "test", ...journeyArgs], process.cwd(), {}, "journeys");
}
if (checks.has("audit")) run([bun, "audit", "--audit-level=high"]);
if (!checks.has("artifacts")) process.exit(0);
run([bun, "scripts/Build.ts"]);
const journeys = (bin: string, extra: Record<string, string> = {}) =>
  run(
    [bun, "test", "--preload", "./tests/e2e/Contract.ts", ...journeyArgs],
    process.cwd(),
    {
      STUBD_CHECK_COVERAGE: "1",
      STUBD_BIN: bin,
      ...extra,
    },
    extra["STUBD_VIA"] === "process" ? "installed" : "binary",
  );

// Install outside the workspace. Missing exports or private dependencies must fail.
const cwd = mkdtempSync(resolve(tmpdir(), "stubd-consumer-"));
const cleanup = () => rmSync(cwd, { recursive: true, force: true });
process.once("exit", cleanup);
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
  process.off("exit", cleanup);
  cleanup();
}
