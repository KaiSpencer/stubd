import { test as base } from "vitest";
import { test, expect, stubdFixtures, type StubdFixtures } from "stubd/vitest";

const strict = base
  .extend<{ tenant: string }>({ tenant: "shop" })
  .extend<StubdFixtures>(
    stubdFixtures({
      strict: true,
      fixture: {
        version: 1,
        routes: [
          {
            method: "GET",
            path: "/items",
            response: { status: 503, next: [{ status: 200 }] },
          },
        ],
      },
    }),
  );

for (const id of [1, 2])
  strict.concurrent("isolated " + id, async ({ api, tenant }) => {
    expect(tenant).toBe("shop");
    expect((await fetch(api.url + "/items")).status).toBe(503);
    await expect(api).toHaveReceived("GET", "/items");
    await expect(api).not.toHaveReceived("GET", "/items", { times: 2 });
    await expect(api).toHaveNoUnmatchedRequests();
  });
test("permissive", async ({ api }) => {
  await fetch(api.url + "/miss");
  await expect(api).not.toHaveNoUnmatchedRequests();
});
test.skip("skip", ({ api }) => Promise.reject(Error(api.url)));
let previous = "";
strict("retry", { retry: 1 }, async ({ api }) => {
  expect((await fetch(api.url + "/items")).status).toBe(503);
  if (!previous) {
    previous = api.url;
    throw Error("retry me");
  }
});
test("count failure", async ({ api }) => {
  await expect(api).toHaveReceived("GET", "/missing", { times: 2 });
});
strict("strict failure", async ({ api }) => {
  await fetch(api.url + "/miss");
});
strict("original failure", async ({ api }) => {
  const secret = "secret-";
  await api.capture(true, { query: true, headers: ["X-Test"] });
  await fetch(api.url + "/" + secret + "path?q=" + secret + "query", {
    method: "POST",
    headers: { "X-Test": secret + "header" },
    body: secret + "body",
  });
  throw Error("original problem");
});
test("overflow", async ({ api }) => {
  for (let i = 0; i < 101; i++) await fetch(api.url + "/miss");
  await expect(api).not.toHaveReceived("GET", "/miss");
});
