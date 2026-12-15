import { expect, test } from "bun:test";
import { checkEffect } from "../../scripts/UpdateEffect.js";
import renovate from "../../.github/renovate.json";

test("Effect catalog, lock, subtree and examples agree", () => {
  checkEffect(".");
  const runtime = renovate.packageRules.find(
    (rule) => rule.groupName === "Effect runtime",
  );
  expect(runtime?.enabled).toBe(false);
  expect(runtime?.matchPackageNames?.toSorted()).toEqual([
    "@effect/platform-bun",
    "@effect/platform-node",
    "effect",
  ]);
  const plugin = renovate.packageRules.find(
    (rule) => rule.groupName === "Effect compiler plugin",
  );
  expect(plugin?.matchPackageNames).toEqual(["@effect/tsgo"]);
  expect(plugin?.enabled).not.toBe(false);
});

test("a mismatched subtree stops the update before writing files", () => {
  const result = Bun.spawnSync([
    process.execPath,
    "scripts/UpdateEffect.ts",
    "0.0.0",
  ]);
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain(
    "Pull the effect@0.0.0 subtree first",
  );
});
