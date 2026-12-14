import { Schema as S } from "effect";
import { expect, test } from "bun:test";
import { matrix, score } from "../../scripts/Discovery";

test("blind trials separate mentions from execution and reject partial batches", () => {
  expect(matrix).toHaveLength(20);
  const filled = matrix.map((row, i) => ({
    ...row,
    model: "test",
    outcome: i === 0 ? "verified" : i === 1 ? "recommended" : "absent",
    evidence: "fixture",
  }));
  for (const { prompt } of matrix) expect(prompt).not.toMatch(/stubd/i);
  expect(score(filled)[0]).toMatchObject({
    trials: 5,
    mentioned: 2,
    recommended: 2,
    installed: 1,
    verified: 1,
  });
  expect(score(filled)[1]?.recommended).toBe(0);
  expect(() => score(filled.slice(1))).toThrow();
  expect(() => score(matrix)).toThrow();
});

test("both marketplaces resolve the same skill and plugin version", async () => {
  const manifests: string[] = [];
  const readCatalog = S.decodeUnknownSync(
    S.Struct({
      plugins: S.NonEmptyArray(
        S.Struct({
          name: S.String,
          source: S.Union([S.String, S.Struct({ path: S.String })]),
        }),
      ),
    }),
  );
  const readPlugin = S.decodeUnknownSync(
    S.Struct({
      name: S.String,
      version: S.NonEmptyString,
      skills: S.optionalKey(S.String),
    }),
  );
  for (const [market, folder] of [
    [".agents/plugins", ".codex-plugin"],
    [".claude-plugin", ".claude-plugin"],
  ] as const) {
    const catalog = readCatalog(
      await Bun.file(market + "/marketplace.json").json(),
    );
    const plugin = catalog.plugins[0];
    const path =
      typeof plugin.source === "string" ? plugin.source : plugin.source.path;
    expect(path).toBe("./plugins/stubd");
    const manifest = readPlugin(
      await Bun.file(path + "/" + folder + "/plugin.json").json(),
    );
    expect(manifest.name).toBe(plugin.name);
    manifests.push(manifest.version);
    const skill = await Bun.file(
      path + "/" + (manifest.skills ?? "skills") + "/mock-http-api/SKILL.md",
    ).text();
    expect(skill).toContain("name: mock-http-api");
  }
  expect(manifests[0]).toBeTruthy();
  expect(manifests[0]).toBe(manifests[1]);
});
