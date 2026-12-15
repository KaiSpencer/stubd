import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const packages = {
  effect: "effect",
  "@effect/platform-bun": "platform/bun",
  "@effect/platform-node": "platform/node",
};
const pin = /effect@\d+\.\d+\.\d+/g;
const guides = [
  "AGENTS.md",
  "apps/docs/src/pages/installation.mdx",
  "apps/docs/src/pages/guides/effect.mdx",
];

const read = (root: string, file: string) =>
  readFileSync(join(root, file), "utf8");
const manifest = (root: string) =>
  JSON.parse(read(root, "package.json")) as {
    workspaces: { catalog: Record<string, string> & { effect: string } };
  };

export function checkEffect(root: string) {
  const catalog = manifest(root).workspaces.catalog;
  const version: string = catalog.effect;
  const lock = Bun.JSONC.parse(read(root, "bun.lock")) as {
    catalog: Record<string, string>;
    packages: Record<string, string[]>;
  };
  for (const [name, path] of Object.entries(packages)) {
    const vendored = JSON.parse(
      read(root, `repos/effect/packages/${path}/package.json`),
    ) as { name: string; version: string };
    assert.equal(vendored.name, name);
    assert.equal(
      vendored.version,
      version,
      `Refresh the subtree for ${name}@${version}`,
    );
    assert.equal(catalog[name], version, name);
    assert.equal(lock.catalog[name], version, name);
    assert.equal(lock.packages[name]?.[0], `${name}@${version}`);
  }
  for (const file of guides) {
    const pins = read(root, file).match(pin);
    assert(
      pins?.length && pins.every((value) => value === "effect@" + version),
      file,
    );
  }
  return version;
}

// Run after pulling the tagged subtree. Git history belongs to the caller.
if (import.meta.main) {
  const target = process.argv[2];
  assert(
    target && /^\d+\.\d+\.\d+$/.test(target),
    "Usage: bun run update:effect VERSION",
  );
  const workspace = manifest(".");
  for (const [name, path] of Object.entries(packages)) {
    const pkg = JSON.parse(
      read(".", `repos/effect/packages/${path}/package.json`),
    ) as { version: string; name: string };
    assert(
      pkg.name === name && pkg.version === target,
      `Pull the effect@${target} subtree first`,
    );
    workspace.workspaces.catalog[name] = target;
  }
  writeFileSync("package.json", JSON.stringify(workspace, null, 2) + "\n");
  for (const file of guides)
    writeFileSync(file, read(".", file).replaceAll(pin, "effect@" + target));
  execFileSync("bun", ["install", "--lockfile-only", "--ignore-scripts"], {
    stdio: "inherit",
  });
  checkEffect(".");
}
