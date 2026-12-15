import { mkdirSync, rmSync, copyFileSync, chmodSync } from "node:fs";
import { resolve } from "node:path";
import workspace from "../package.json";
import base from "../tsconfig.base.json";
import manifest from "../packages/stubd/package.json";

const cli = "apps/cli/src/main.ts";
const sdk = [
  "packages/stubd/src/index.ts",
  "packages/stubd/src/effect.ts",
  "packages/stubd/src/fixture.ts",
];
const declarations = [
  ...sdk,
  "packages/stubd/src/Routes.ts",
  "packages/core/src/Model.ts",
  "packages/core/src/Fixture.ts",
  "packages/core/src/Template.ts",
  "packages/core/src/Matcher.ts",
  "packages/core/src/Behavior.ts",
  "packages/core/src/ResponseInput.ts",
  "packages/core/src/Decision.ts",
  "packages/core/src/RuleData.ts",
  "packages/core/src/Rule.ts",
  "packages/core/src/Http.ts",
  "packages/core/src/Response.ts",
  "packages/core/src/Errors.ts",
];
function run(args: string[], cwd = process.cwd()) {
  const result = Bun.spawnSync([process.execPath, ...args], {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) throw new Error(args.join(" ") + " failed");
}
export async function buildPackage(dir: string) {
  const head = await Bun.$`git rev-parse --verify HEAD`.quiet().nothrow();
  const out = resolve(dir, "package");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const decl = resolve(dir, "decl");
  rmSync(decl, { recursive: true, force: true });
  for (const target of ["node", "bun"]) {
    const flags = [
      "--target=" + target,
      "--external",
      "effect",
      "--external",
      "@effect/*",
    ];
    run(["build", ...sdk, ...flags, "--outdir", out + "/" + target]);
  }
  // Bun --dts also emits .aot.ts and reads compiler options from the output package.
  await Bun.write(
    resolve(decl, "package.json"),
    JSON.stringify({ private: true, compilerOptions: base.compilerOptions }),
  );
  run([
    "build",
    ...declarations,
    "--target=node",
    "--packages",
    "external",
    "--dts",
    "--root=.",
    "--outdir",
    decl,
  ]);
  // Preserve the relative imports Bun emits between the SDK and its schema types.
  for (const source of declarations) {
    const file = source.slice(0, -".ts".length);
    const dest = out + "/types/" + file.slice("packages/".length) + ".d.ts";
    await Bun.write(dest, Bun.file(resolve(decl, file + ".d.ts")));
  }
  // The CLI starts a fresh Node process per command. Only SDKs share the caller's Effect runtime.
  run(["build", cli, "--target=node", "--outfile", out + "/cli.js"]);
  const bin = Bun.file(out + "/cli.js");
  const code = await bin.text();
  await Bun.write(bin, "#!/usr/bin/env node\n" + code.replace(/^#!.*\n/, ""));
  chmodSync(out + "/cli.js", 0o755);
  const entry = (name: string) => ({
    types: `./types/stubd/src/${name}.d.ts`,
    bun: `./bun/${name}.js`,
    default: `./node/${name}.js`,
  });
  await Bun.write(
    out + "/package.json",
    JSON.stringify(
      {
        name: manifest.name,
        version: manifest.version,
        gitHead: head.exitCode === 0 ? head.text().trim() : undefined,
        description:
          "Local HTTP mock server for CLI, MCP and integration tests. Simulate failures, inspect requests and verify retries.",
        homepage: "https://stubd.vercel.app/",
        bugs: { url: "https://github.com/stubd/stubd/issues" },
        keywords: [
          "mock-server",
          "http-mock",
          "mock-api",
          "api-mocking",
          "http-stub",
          "integration-testing",
          "cli",
          "mcp-server",
          "claude-code",
          "codex",
          "agent-skills",
        ],
        repository: {
          type: "git",
          url: "git+https://github.com/stubd/stubd.git",
        },
        publishConfig: { access: "public" },
        license: manifest.license,
        type: "module",
        files: [
          "cli.js",
          "schema.json",
          "THIRD_PARTY_NOTICES.txt",
          "node/*.js",
          "types/**/*.d.ts",
          "bun/*.js",
        ],
        bin: { stubd: "./cli.js" },

        exports: {
          ".": entry("index"),
          "./effect": entry("effect"),
          "./fixture": entry("fixture"),
          "./schema.json": "./schema.json",
        },
        dependencies: workspace.workspaces.catalog,
      },
      null,
      2,
    ),
  );
  copyFileSync("apps/docs/public/schemas/v1.json", out + "/schema.json");
  copyFileSync(
    "packages/stubd/THIRD_PARTY_NOTICES.txt",
    out + "/THIRD_PARTY_NOTICES.txt",
  );
  for (const file of ["README.md", "LICENSE"])
    copyFileSync(file, out + "/" + file);
  run(
    ["pm", "pack", "--ignore-scripts", "--filename", resolve(dir, "stubd.tgz")],
    out,
  );
}
export function buildBinary(dir: string) {
  run(["build", cli, "--compile", "--aot", "--outfile", resolve(dir, "stubd")]);
}
if (import.meta.main) {
  await buildPackage("dist");
  buildBinary("dist");
}
