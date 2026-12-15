import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const verify = resolve(import.meta.dir, "../scripts/Verify.ts");

test("dry runs select stages without build outputs", () => {
  const cwd = mkdtempSync(resolve(tmpdir(), "stubd-plan-"));
  try {
    const run = (...cmd: string[]) => {
      const result = Bun.spawnSync(cmd, { cwd });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout.toString().trim();
    };
    const dry = (...args: string[]) =>
      run(process.execPath, verify, "--dry-run", ...args);
    run("git", "init", "-q");
    run(
      "git",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-qm",
      "fixture",
    );
    expect(dry("--changed", "--base=HEAD")).toEndWith(
      "Selected checks: quality, docs, tests, artifacts, audit",
    );
    expect(dry("--stage=artifacts")).toBe("Selected checks: artifacts");
    expect(dry("--stage=types", "--skip-docs")).toBe("Selected checks: types");
    expect(dry("--stage=quality")).toBe("Selected checks: quality, docs");
    expect(readdirSync(cwd)).toEqual([".git"]);

    writeFileSync(resolve(cwd, "CONTRIBUTING.md"), "notes");
    expect(run(process.execPath, verify, "--changed")).toEndWith(
      "Selected checks: none",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
