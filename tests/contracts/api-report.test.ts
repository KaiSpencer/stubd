import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

test("installed API reports catch removed exports and changed referenced types", async () => {
  const cwd = mkdtempSync(resolve(tmpdir(), "stubd-api-"));
  const pkg = resolve(cwd, "node_modules/stubd");
  const script = resolve("scripts/ApiReport.ts");
  const run = (...args: string[]) =>
    Bun.spawnSync(["node", script, cwd, ...args], { cwd });
  try {
    await Bun.write(
      resolve(pkg, "package.json"),
      JSON.stringify({
        name: "stubd",
        type: "module",
        exports: {
          ".": { types: "./promise.d.ts" },
          "./effect": { types: "./scope.d.ts" },
        },
      }),
    );
    const promise = resolve(pkg, "promise.d.ts");
    const shared = resolve(pkg, "shared.d.ts");
    await Bun.write(
      promise,
      'export * as Http from "./verbs.js";\nexport declare function stub(): void;',
    );
    await Bun.write(
      resolve(pkg, "verbs.d.ts"),
      "export declare function get(path: string): void;",
    );
    await Bun.write(
      resolve(pkg, "scope.d.ts"),
      'export type { Server } from "./shared.js";',
    );
    await Bun.write(
      shared,
      "export interface Server { port: number }\nexport type Private = 1;",
    );
    const update = run("--update");
    expect(update.exitCode, update.stderr.toString()).toBe(0);
    const read = (name: string) =>
      Bun.file(resolve(cwd, "api", name + ".api.md")).text();
    const before = await read("stubd");
    expect(before).toContain("get(path: string)");
    expect(before).not.toContain(cwd);
    expect(await read("stubd-effect")).not.toContain("Private");
    await Bun.write(
      shared,
      "export interface Server { port: number }\nexport type Private = 2;",
    );
    expect(run().exitCode).toBe(0);
    await Bun.write(promise, 'export * as Http from "./verbs.js";');
    await Bun.write(shared, "export interface Server { port: string }");
    const check = run();
    expect(check.exitCode).toBe(1);
    expect(check.stderr.toString()).toContain("api/stubd.api.md");
    expect(check.stderr.toString()).toContain("api/stubd-effect.api.md");
    expect(await read("stubd")).toBe(before);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
