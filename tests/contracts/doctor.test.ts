import { expect, test } from "bun:test";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import workspace from "../../package.json";

const version = readFileSync(".bun-version", "utf8").trim();
test("packageManager matches the dated package installed by setup", () => {
  expect(version).toMatch(/^\d+\.\d+\.\d+-canary\.\d{8}\.\d+$/);
  expect(workspace.packageManager).toBe(`bun@${version}`);
  expect(readFileSync(".bun-revision", "utf8").trim()).toMatch(/^[a-f0-9]{9}$/);
});

test("doctor reports all fixes before installation and accepts the running revision independently of the npm version", () => {
  const cwd = mkdtempSync(join(tmpdir(), "stubd-doctor-test-"));
  try {
    mkdirSync(join(cwd, "scripts"));
    copyFileSync("scripts/Doctor.ts", join(cwd, "scripts/Doctor.ts"));
    copyFileSync("package.json", join(cwd, "package.json"));
    writeFileSync(join(cwd, ".bun-version"), "1.0.0-canary.20000101.1");
    const wrong = Bun.revision.startsWith("000000000")
      ? "111111111"
      : "000000000";
    writeFileSync(join(cwd, ".bun-revision"), wrong);
    const command = [process.execPath, "scripts/Doctor.ts"];
    const failure = Bun.spawnSync(command, {
      cwd,
      env: { ...process.env, PATH: cwd, TMPDIR: join(cwd, "missing") },
    });
    expect(failure.exitCode).toBe(1);
    const errors = failure.stderr.toString();
    for (const fix of [
      "Set packageManager",
      "+" + wrong,
      "Node 26",
      "npm --version",
      "bun install --frozen-lockfile",
      "TMPDIR",
    ])
      expect(errors).toContain(fix);

    writeFileSync(join(cwd, ".bun-version"), version);
    writeFileSync(join(cwd, ".bun-revision"), Bun.revision.slice(0, 9));
    for (const path of ["node_modules", "apps"])
      symlinkSync(resolve(path), join(cwd, path));
    const success = Bun.spawnSync(command, { cwd });
    expect(success.exitCode, success.stderr.toString()).toBe(0);
    expect(success.stdout.toString()).toContain("Workspace dependencies");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
