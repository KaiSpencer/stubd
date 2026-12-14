import { expect, test } from "bun:test";
import { dirname, resolve, sep } from "node:path";

const layers: Record<string, readonly string[]> = {
  "packages/core": [],
  "packages/runtime": ["@stubd/core"],
  "packages/platform-posix": ["@stubd/core", "node:net", "node:child_process"],
  "packages/platform-web": ["@stubd/core/engine"],
  "packages/platform-bun": ["@stubd/runtime", "@effect/platform-bun"],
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
    "../package.json",
  ],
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
              allowed.some((pkg) => path === pkg || path.startsWith(pkg + "/")),
            file + " imports " + path,
          ).toBeTrue();
        }
        if (directory === "packages/core" || directory === "packages/runtime")
          expect(source, file).not.toMatch(/\b(?:Bun|process)\./);
        if (
          directory === "apps/cli" &&
          (file === "main.ts" || file === "Mcp.ts")
        ) {
          expect(
            ts
              .scanImports(source.replace(/^#!.*\n/, ""))
              .map((entry) => entry.path),
          ).toContain("./Operations");
          expect(source, file).not.toMatch(/\bdecode(?:Get|Stub|Stop)\b/);
        }
        if (directory !== "packages/stubd" && directory !== "apps/cli")
          expect(source, file).not.toMatch(
            /\bEffect\.run(?:Promise|Sync|Fork)/,
          );
        if (directory === "apps/cli" && file !== "main.ts")
          expect(source, file).not.toMatch(
            /\bprocess\.|\bEffect\.run(?:Promise|Sync|Fork)/,
          );
      }
    },
  );
}

test("the engine bundles for browsers without the control plane or platform adapters", async () => {
  const root = "packages/core/src";
  for (const file of [
    "Engine.ts",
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
          "./Matcher.js",
          "./Behavior.js",
          "./ResponseInput.js",
          "./Decision.js",
          "./Http.js",
          "./Response.js",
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
  expect(result.success, result.logs.join("\n")).toBeTrue();
  for (const output of result.outputs)
    expect(ts.scanImports(await output.text())).toEqual([]);
});
