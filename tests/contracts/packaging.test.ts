import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { publicDeclarations } from "../../scripts/Build";

test("package follows public declaration references and skips implementation files", async () => {
  const root = mkdtempSync(resolve(tmpdir(), "stubd-types-"));
  try {
    await Bun.write(
      resolve(root, "stubd/src/index.d.ts"),
      'export type { A } from "./A.js";',
    );
    for (const name of [
      "bun",
      "effect",
      "fixture",
      "jest",
      "playwright",
      "vitest",
    ])
      await Bun.write(
        resolve(root, "stubd/src/" + name + ".d.ts"),
        "export {};",
      );
    await Bun.write(
      resolve(root, "stubd/src/A.d.ts"),
      'export type A = import("../../core/src/B.js").B;',
    );
    await Bun.write(
      resolve(root, "core/src/B.d.ts"),
      "export type B = string;",
    );
    await Bun.write(resolve(root, "core/src/Unused.d.ts"), "export {};");
    expect(publicDeclarations(root).sort()).toEqual([
      "core/src/B.d.ts",
      "stubd/src/A.d.ts",
      "stubd/src/bun.d.ts",
      "stubd/src/effect.d.ts",
      "stubd/src/fixture.d.ts",
      "stubd/src/index.d.ts",
      "stubd/src/jest.d.ts",
      "stubd/src/playwright.d.ts",
      "stubd/src/vitest.d.ts",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
