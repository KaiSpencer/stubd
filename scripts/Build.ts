import { mkdirSync, rmSync, copyFileSync, chmodSync } from "node:fs";
import { resolve } from "node:path";
import workspace from "../package.json";
import manifest from "../packages/stubd/package.json";

const out = resolve("dist/package");
const cli = "apps/cli/src/main.ts";
const sdk = ["packages/stubd/src/index.ts", "packages/stubd/src/effect.ts"];
function run(args: string[], cwd = process.cwd()) {
  const result = Bun.spawnSync([process.execPath, ...args], {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) process.exit(result.exitCode || 1);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
rmSync("dist/decl", { recursive: true, force: true });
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
run([
  "build",
  ...sdk,
  "packages/core/src/Model.ts",
  "packages/core/src/Errors.ts",
  "--target=node",
  "--packages",
  "external",
  "--dts",
  "--outdir",
  "dist/decl",
]);
// Preserve the relative imports Bun emits between the SDK and its schema types.
for (const file of [
  "stubd/src/index",
  "stubd/src/effect",
  "core/src/Model",
  "core/src/Errors",
]) {
  const dest = out + "/types/" + file + ".d.ts";
  await Bun.write(dest, Bun.file("dist/decl/" + file + ".d.ts"));
}
run([
  "build",
  cli,
  "--target=node",
  "--external",
  "effect",
  "--external",
  "@effect/*",
  "--outfile",
  out + "/cli.js",
]);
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
      private: true,
      license: manifest.license,
      type: "module",
      files: ["cli.js", "node/*.js", "types/**/*.d.ts", "bun/*.js"],
      bin: { stubd: "./cli.js" },

      exports: { ".": entry("index"), "./effect": entry("effect") },
      dependencies: workspace.workspaces.catalog,
    },
    null,
    2,
  ),
);
for (const file of ["README.md", "LICENSE"])
  copyFileSync(file, out + "/" + file);
run(
  ["pm", "pack", "--ignore-scripts", "--filename", resolve("dist/stubd.tgz")],
  out,
);
for (const aot of [false, true]) {
  run([
    "build",
    cli,
    "--compile",
    ...(aot ? ["--aot"] : []),
    "--outfile",
    aot ? "dist/stubd-aot" : "dist/stubd",
  ]);
}
