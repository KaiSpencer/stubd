import { parseArgs } from "node:util";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { buildBinary, buildPackage } from "./Build";
import { pin, prune } from "./ArtifactCache";
import { targets } from "../tests/e2e/targets";

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    via: { type: "string", default: "all" },
    report: { type: "string" },
    "no-build": { type: "boolean" },
  },
});
const selected = targets.filter(
  (t) => values.via === "all" || t === values.via,
);
if (
  !selected.length ||
  (values.report !== undefined && values.report !== "parity")
)
  throw new Error(
    "Expected --via all|cli|mcp|js|effect and optional --report parity",
  );

const root = resolve("dist/e2e");
mkdirSync(root, { recursive: true });
// Only inputs to the artifact belong here. Editing a contract must be cheap.
async function artifact(kind: "binary" | "sdk") {
  const hash = new Bun.CryptoHasher("sha256");
  hash.update(
    JSON.stringify([
      kind,
      Bun.version,
      Bun.revision,
      process.platform,
      process.arch,
    ]),
  );
  const inputs = [
    ...new Bun.Glob("{apps,packages}/*/src/**/*").scanSync("."),
    ...new Bun.Glob("{apps,packages}/*/{package.json,tsconfig.json}").scanSync(
      ".",
    ),
  ];
  for (const entry of [
    "apps/cli/src/main.ts",
    "packages/stubd/src/index.ts",
    "packages/core/src/Model.ts",
    "apps/cli/package.json",
    "packages/stubd/package.json",
  ]) {
    if (!inputs.includes(entry))
      throw new Error("Missing build input " + entry);
  }
  for (const file of [
    "bun.lock",
    "bunfig.toml",
    "package.json",
    "tsconfig.json",
    "tsconfig.base.json",
    "scripts/Build.ts",
    "scripts/E2E.ts",
    ...(kind === "sdk" ? ["README.md", "LICENSE"] : []),
    ...inputs.sort(),
  ]) {
    if (
      kind === "binary" &&
      (file.startsWith("packages/stubd/src/") ||
        file.startsWith("packages/platform-node/"))
    )
      continue;
    hash
      .update(file + "\0")
      .update(readFileSync(file))
      .update("\0");
  }
  const dir = resolve(root, hash.digest("hex"));
  const result =
    kind === "binary" ? "stubd" : "node_modules/stubd/package.json";
  const reserve = async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const release = pin(dir);
      if (release) {
        if (existsSync(resolve(dir, result))) {
          releases.push(release);
          return true;
        }
        release();
        return false;
      }
      if (!existsSync(dir)) return false;
      await Bun.sleep(10);
    }
    throw new Error("Timed out acquiring artifact " + dir);
  };
  if (await reserve()) {
    console.log(kind, "cached");
    return dir;
  }
  if (values["no-build"])
    throw new Error(
      "No current " + kind + " artifact. Run without --no-build.",
    );
  const temp = mkdtempSync(resolve(root, "build-"));
  try {
    const start = performance.now();
    if (kind === "binary") buildBinary(temp);
    else {
      await buildPackage(temp);
      writeFileSync(resolve(temp, "package.json"), '{"private":true}');
      const install = Bun.spawnSync(
        [
          "npm",
          "install",
          "--prefix",
          temp,
          "--ignore-scripts",
          "--no-audit",
          "--no-fund",
          "--prefer-offline",
          resolve(temp, "stubd.tgz"),
        ],
        { cwd: temp, stderr: "inherit" },
      );
      if (install.exitCode !== 0) throw new Error("SDK installation failed");
    }
    try {
      renameSync(temp, dir);
    } catch (error) {
      if (!existsSync(resolve(dir, result))) throw error;
    }
    if (!(await reserve())) throw new Error("Missing built " + kind);
    console.log(kind, Math.round(performance.now() - start), "ms");
    return dir;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
const releases: Array<() => void> = [];
try {
  const env: Record<string, string> = {
    STUBD_CHECK_COVERAGE: "1",
    STUBD_VIA: values.via,
    STUBD_REPORT: values.report ?? "",
  };
  const files = [
    ...new Bun.Glob("tests/journeys/**/*.contract.test.ts").scanSync("."),
  ]
    .sort()
    .map((file) => "./" + file);
  if (!files.length) throw new Error("No contracts found");
  if (selected.includes("cli") || selected.includes("mcp")) {
    env["STUBD_BIN"] = resolve(await artifact("binary"), "stubd");
    files.push("./tests/journeys/version.test.ts");
  }
  if (selected.includes("js") || selected.includes("effect"))
    env["STUBD_CONSUMER"] = await artifact("sdk");
  if (selected.includes("cli"))
    files.push(
      "./tests/journeys/cli.test.ts",
      "./tests/journeys/process.test.ts",
    );
  if (selected.includes("mcp")) files.push("./tests/journeys/mcp.test.ts");
  // Register the parity hook before discovery so afterAll spans every contract file.
  const preload = ["--preload", "./tests/e2e/Contract.ts"];
  const result = Bun.spawnSync(
    [
      process.execPath,
      "test",
      ...preload,
      "--concurrent",
      "--max-concurrency=4",
      ...files,
    ],
    { env: { ...process.env, ...env }, stdout: "inherit", stderr: "inherit" },
  );
  process.exitCode = result.exitCode ?? 1;
} finally {
  for (const release of releases) release();
  prune(root);
}
