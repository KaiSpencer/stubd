import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

function prepare(target: string) {
  assert(
    /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(target),
    "Expected a stable x.y.z version",
  );
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  assert.equal(
    git(".", "status", "--porcelain"),
    "",
    "Start with a clean checkout",
  );
  const revision = read(".", ".bun-revision").trim();
  assert(
    /^[a-f0-9]{9}$/.test(revision) && Bun.revision.startsWith(revision),
    "Use the pinned Bun revision. Run bun run doctor for setup instructions.",
  );
  const current = checkEffect(".");
  assert(
    Bun.semver.order(target, current) > 0,
    "Expected a newer Effect version",
  );
  const branch = `update/effect-${target}`;
  assert.equal(
    git(".", "branch", "--list", branch),
    "",
    "Update branch already exists",
  );
  const temp = mkdtempSync(join(tmpdir(), "stubd-effect-"));
  const root = join(temp, "checkout");
  try {
    git(".", "worktree", "add", "--detach", root, "HEAD");
    try {
      git(
        root,
        "subtree",
        "pull",
        "--prefix=repos/effect",
        "https://github.com/Effect-TS/effect.git",
        `refs/tags/effect@${target}`,
        "--squash",
      );
      assert.equal(
        git(root, "rev-parse", "HEAD:repos/effect"),
        git(root, "rev-parse", "FETCH_HEAD^{tree}"),
        "Subtree differs from upstream",
      );
      const workspace = manifest(root);
      for (const name of Object.keys(packages))
        workspace.workspaces.catalog[name] = target;
      writeFileSync(
        join(root, "package.json"),
        JSON.stringify(workspace, null, 2) + "\n",
      );
      for (const file of guides) {
        writeFileSync(
          join(root, file),
          read(root, file).replaceAll(pin, "effect@" + target),
        );
      }
      execFileSync("bun", ["install", "--lockfile-only", "--ignore-scripts"], {
        cwd: root,
        stdio: "inherit",
      });
      assert.equal(checkEffect(root), target);
      git(root, "add", "--", "package.json", "bun.lock", ...guides);
      git(root, "commit", "-m", `Align Effect workspace with effect@${target}`);
      git(root, "branch", branch);
      console.log(
        `Prepared ${branch}. Switch to it, install with --frozen-lockfile and run bun run verify.`,
      );
    } finally {
      git(".", "worktree", "remove", "--force", root);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  assert(
    process.argv.length === 3 && process.argv[2],
    "Usage: bun run update:effect VERSION",
  );
  prepare(process.argv[2]);
}
