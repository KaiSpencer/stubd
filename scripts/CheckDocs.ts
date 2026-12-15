import assert from "node:assert/strict";

const site = "https://stubd.vercel.app";
const output = "apps/docs/dist/public/";
assert.deepEqual(
  await Bun.file(output + "schemas/v1.json").json(),
  await Bun.file("apps/docs/public/schemas/v1.json").json(),
);
const sitemap = await Bun.file(output + "sitemap.xml").text();
const index = await Bun.file(output + "llms.txt").text();
assert(
  (await Bun.file(output + "robots.txt").text()).includes(
    "Sitemap: " + site + "/sitemap.xml",
  ),
);
for (const page of new Bun.Glob("{recipes,compare}/*.mdx").scanSync(
  "apps/docs/src/pages",
)) {
  const route = "/" + page.slice(0, -4);
  assert(sitemap.includes("<loc>" + site + route + "</loc>"), route);
  assert(
    index.includes("(" + route + ".md)") ||
      index.includes("(" + site + route + ".md)"),
    route,
  );
}
