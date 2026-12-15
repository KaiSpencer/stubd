import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

test("prepare a complete local branch only after a matching subtree pull and lock refresh", () => {
  const temp = mkdtempSync(join(tmpdir(), "stubd-upgrade-test-"));
  const upstream = join(temp, "upstream");
  const repo = join(temp, "workspace");
  const env = {
    ...process.env,
    PATH: temp + ":" + process.env["PATH"],
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  const update = (version: string) =>
    Bun.spawnSync(
      [process.execPath, resolve("scripts/UpdateEffect.ts"), version],
      { cwd: repo, env },
    );
  try {
    for (const dir of [upstream, repo]) {
      mkdirSync(dir);
      git(dir, "init", "-q");
    }
    git(
      repo,
      "config",
      `url.${upstream}.insteadOf`,
      "https://github.com/Effect-TS/effect.git",
    );
    writeFileSync(join(repo, ".bun-revision"), Bun.revision.slice(0, 9));
    const names = ["effect", "@effect/platform-node", "@effect/platform-bun"];
    const catalog = Object.fromEntries(names.map((name) => [name, "1.0.0"]));
    writeFileSync(
      join(repo, "package.json"),
      JSON.stringify({
        workspaces: { catalog },
        devDependencies: { "@effect/tsgo": "0.1.0" },
      }),
    );
    writeFileSync(
      join(repo, "bun.lock"),
      JSON.stringify({
        catalog,
        packages: Object.fromEntries(
          names.map((name) => [name, [name + "@1.0.0"]]),
        ),
      }),
    );
    mkdirSync(join(repo, "apps/docs/src/pages/guides"), { recursive: true });
    for (const path of [
      "AGENTS.md",
      "apps/docs/src/pages/installation.mdx",
      "apps/docs/src/pages/guides/effect.mdx",
    ]) {
      writeFileSync(
        join(repo, path),
        path === "AGENTS.md" ? "effect@1.0.0." : "effect@1.0.0`",
      );
    }
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "base");
    for (const version of ["1.0.0", "1.1.0"]) {
      for (const name of names) {
        const path = join(
          upstream,
          "packages",
          name.replace("@effect/platform-", "platform/"),
        );
        mkdirSync(path, { recursive: true });
        writeFileSync(
          join(path, "package.json"),
          JSON.stringify({ name, version }),
        );
      }
      git(upstream, "add", ".");
      git(upstream, "commit", "-qm", version);
      git(upstream, "tag", "effect@" + version);
      if (version === "1.0.0")
        git(
          repo,
          "subtree",
          "add",
          "--prefix=repos/effect",
          upstream,
          "effect@1.0.0",
          "--squash",
        );
    }
    const head = git(repo, "rev-parse", "HEAD");
    const branch = "update/effect-1.1.0";
    writeFileSync(join(temp, "bun"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    for (const version of ["latest", "1.0.0", "1.1.0"])
      expect(update(version).exitCode).not.toBe(0);
    expect(git(repo, "branch", "--list", branch)).toBe("");
    writeFileSync(
      join(temp, "bun"),
      "#!/bin/sh\nsed 's/1[.]0[.]0/1.1.0/g' bun.lock > new && mv new bun.lock\n",
    );
    const result = update("1.1.0");
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(git(repo, "rev-parse", branch + ":repos/effect")).toBe(
      git(upstream, "rev-parse", "HEAD^{tree}"),
    );
    expect(git(repo, "show", branch + ":package.json")).toContain(
      '"@effect/tsgo": "0.1.0"',
    );
    const prepared = git(repo, "rev-parse", branch);
    expect(update("1.1.0").exitCode).not.toBe(0);
    expect(git(repo, "rev-parse", branch)).toBe(prepared);
    expect(git(repo, "rev-parse", "HEAD")).toBe(head);
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}, 20_000);
