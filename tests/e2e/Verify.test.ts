import { expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

test("source verification discovers new suites and runs each case once", async () => {
  const cwd = mkdtempSync(resolve(tmpdir(), "stubd-verify-"));
  try {
    copyFileSync("bunfig.toml", resolve(cwd, "bunfig.toml"));
    for (const file of [
      "root.test.ts",
      "future/nested.spec.ts",
      "journeys/nested/cli.test.ts",
      "dist/ignored.test.ts",
      "repos/ignored.test.ts",
    ]) {
      await Bun.write(
        resolve(cwd, "tests", file),
        `import { test } from "bun:test";
         test("fixture", () => console.log("${file}"));`,
      );
    }
    const run = (stage: string) => {
      const result = Bun.spawnSync(
        [process.execPath, resolve("scripts/Verify.ts"), "--stage=" + stage],
        { cwd },
      );
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout
        .toString()
        .split("\n")
        .filter((line) => line.endsWith(".ts"))
        .sort();
    };
    const serial = ["future/nested.spec.ts", "root.test.ts"];
    expect(run("unit")).toEqual(serial);
    expect(run("tests")).toEqual(
      [...serial, "journeys/nested/cli.test.ts"].sort(),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
