import { expect, test } from "bun:test";
import { dirname, resolve, sep } from "node:path";

const layers: Record<string, readonly string[]> = {
  "packages/core": [],
  "packages/runtime": ["@stubd/core"],
  "packages/platform-posix": ["@stubd/core", "node:net", "node:child_process"],
  "packages/platform-web": ["@stubd/core/engine"],
  "packages/platform-bun": ["@stubd/platform-node", "@effect/platform-bun"],
  "packages/platform-node": [
    "@stubd/runtime",
    "@effect/platform-node",
    "node:http",
  ],
  "packages/stubd": ["@stubd/runtime", "#model", "#platform"],
  "apps/cli": [
    "@stubd/core",
    "@stubd/runtime",
    "@stubd/platform-posix",
    "#platform",
    "../../../packages/stubd/package.json",
  ],
};
// Optional runner imports belong only in their respective public entry points.
const adapterImports: Record<string, string> = {
  "packages/stubd/bun.ts": "bun:test",
  "packages/stubd/jest.ts": "@jest/globals",
  "packages/stubd/vitest.ts": "vitest",
  "packages/stubd/playwright.ts": "@playwright/test",
  "packages/stubd/testing/Lifecycle.ts": "stubd",
};
const ts = new Bun.Transpiler({ loader: "ts" });
for (const [directory, dependencies] of Object.entries(layers)) {
  test(
    directory + " respects dependency direction and runtime boundaries",
    async () => {
      const root = resolve(directory, "src");
      const allowed = ["effect", ...dependencies];
      for await (const file of new Bun.Glob("**/*.ts").scan(root)) {
        const source = await Bun.file(resolve(root, file)).text();
        for (const { path } of ts.scanImports(source.replace(/^#!.*\n/, ""))) {
          const local =
            path.startsWith(".") &&
            resolve(root, dirname(file), path).startsWith(root + sep);
          expect(
            local ||
              path === adapterImports[directory + "/" + file] ||
              allowed.some((pkg) => path === pkg || path.startsWith(pkg + "/")),
            file + " imports " + path,
          ).toBeTrue();
        }
        if (
          directory === "apps/cli" &&
          (file === "Commands.ts" || file === "Mcp.ts")
        ) {
          expect(
            ts
              .scanImports(source.replace(/^#!.*\n/, ""))
              .map((entry) => entry.path),
          ).toContain("./Operations");
        }
        if (directory === "apps/cli" && file !== "Operations.ts") {
          expect(source, file).not.toMatch(/\bdecode(?:Get|Stub|Stop)\b/);
        }
      }
    },
  );
}

test("the engine bundles for browsers without the control plane or platform adapters", async () => {
  const root = "packages/core/src";
  for (const file of [
    "Engine.ts",
    "Template.ts",
    "CompiledMatcher.ts",
    "Precedence.ts",
    "ResponseSteps.ts",
    "RuleData.ts",
    "Rule.ts",
    "Matcher.ts",
    "Behavior.ts",
    "ResponseInput.ts",
    "Decision.ts",
    "Http.ts",
    "Response.ts",
  ]) {
    const source = await Bun.file(root + "/" + file).text();
    for (const { path } of ts.scanImports(source)) {
      expect(
        [
          "effect",
          "./RuleData.js",
          "./Template.js",
          "effect/crypto",
          "./CompiledMatcher.js",
          "./Precedence.js",
          "./ResponseSteps.js",
          "./Matcher.js",
          "./Behavior.js",
          "./ResponseInput.js",
          "./Decision.js",
          "./Http.js",
        ],
        file + " imports " + path,
      ).toContain(path);
    }
  }
  const result = await Bun.build({
    entrypoints: [
      root + "/Engine.ts",
      root + "/Http.ts",
      root + "/Response.ts",
      root + "/Rule.ts",
      "packages/platform-web/src/index.ts",
    ],
    target: "browser",
    throw: false,
  });
  expect(
    result.success,
    result.logs.map((log) => log.message).join("\n"),
  ).toBeTrue();
  for (const output of result.outputs)
    expect(ts.scanImports(await output.text())).toEqual([]);
});

// Exercise the actual config, including file globs, without writing bad source.
test("lint rejects platform leaks and unchecked operations in the engine", () => {
  const lint = (file: string, source: string) => {
    const result = Bun.spawnSync(
      [
        process.execPath,
        "lint",
        "--stdin",
        "--stdin-filename",
        file,
        "--format=unix",
      ],
      { stdin: Buffer.from(source) },
    );
    return {
      code: result.exitCode,
      report: result.stdout.toString() + result.stderr.toString(),
    };
  };
  const engine = "packages/core/src/Engine.ts";
  const bad = lint(
    engine,
    `
    import type { Session } from "./Model.js";
    export async function load(session: Session): Promise<void> {
      await Promise.resolve(session);
      setTimeout(callback, Date.now());
      Effect.runPromise(program);
      Effect.fn(function* () {});
      Schema.decodeUnknownSync(input);
      Ref.makeUnsafe(0);
      model.make(input, { disableChecks: true });
    }
  `,
  );
  expect(bad.code).toBe(1);
  for (const reason of [
    "independent of RPC",
    "Return Effect",
    "yield*",
    "setTimeout",
    "Clock.currentTimeMillis",
    "Run Effect only",
    "Name Effect.fn",
    "decodeUnknownEffect",
    "checked Effect API",
    "Schema validation",
  ])
    expect(bad.report).toContain(reason);

  const run = "export const result = Effect.runPromise(program);";
  for (const file of ["packages/stubd/src/index.ts", "apps/cli/src/main.ts"]) {
    const allowed = lint(file, run);
    expect(allowed.code, allowed.report).toBe(0);
  }
  expect(lint("packages/stubd/src/effect.ts", run).report).toContain(
    "Run Effect only",
  );
});
