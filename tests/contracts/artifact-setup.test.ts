import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

test("a failed SDK install reports once and releases the shared project", () => {
  using root = mkdtempDisposableSync(resolve(tmpdir(), "stubd-setup-"));
  const cwd = root.path;
  mkdirSync(resolve(cwd, "dist/package"), { recursive: true });
  writeFileSync(resolve(cwd, "dist/package/cli.js"), "");
  mkdirSync(resolve(cwd, "examples"));
  writeFileSync(resolve(cwd, "examples/consumer.mts"), "");
  const attempts = resolve(cwd, "attempts");
  writeFileSync(
    resolve(cwd, "npm"),
    '#!/bin/sh\npwd >> "$ATTEMPTS"\nexit 42\n',
    {
      mode: 0o755,
    },
  );
  const result = Bun.spawnSync(
    [
      process.execPath,
      "test",
      "--aot",
      "--concurrent",
      "--max-concurrency=2",
      resolve(import.meta.dir, "../artifacts/Sdk.ts"),
      "-t",
      "Bun example|node consumer.mts",
    ],
    {
      cwd,
      env: {
        ...process.env,
        ATTEMPTS: attempts,
        PATH: cwd + ":" + process.env["PATH"],
        npm_config_offline: "true",
      },
      timeout: 15000,
    },
  );
  const output = Bun.stripANSI(
    result.stderr.toString() + result.stdout.toString(),
  );
  expect(result.exitCode).toBe(1);
  // GitHub Actions repeats the diagnostic in an ::error annotation.
  expect(output).toContain("npm exited with 42");
  expect(output).toMatch(/^ +1 fail$/m);
  const project = readFileSync(attempts, "utf8").trim();
  expect(project).toMatch(/^.*stubd-consumer-sdk-[^/\n]+$/);
  expect(existsSync(project)).toBe(false);
}, 20000);
