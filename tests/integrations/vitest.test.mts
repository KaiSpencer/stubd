import { test as base, vi } from "vitest";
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

test("explains incorrect counts", async ({ api }) => {
  await expect(
    expect(api).toHaveReceived("GET", "/missing", { times: 2 }),
  ).rejects.toThrow("Expected GET /missing exactly 2 times, received 0.");
});

test("negation cannot mask incomplete history", async ({ api }) => {
  for (let i = 0; i < 101; i++) await fetch(api.url + "/miss");
  await expect(
    expect(api).not.toHaveReceived("GET", "/miss"),
  ).rejects.toMatchObject({ _tag: "HistoryIncomplete", dropped: 1 });
});

strict.fails(
  "strict mode rejects an unmatched request at teardown",
  async ({ api }) => {
    await fetch(api.url + "/miss");
  },
);

base(
  "logs redacted diagnostics without replacing the failure",
  async (context) => {
    using stderr = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = stubdFixtures({ strict: true });
    await expect(
      api(context, async (server) => {
        await server.capture(true, { query: true, headers: ["X-Test"] });
        await fetch(server.url + "/secret-path?q=secret-query", {
          method: "POST",
          headers: { "X-Test": "secret-header" },
          body: "secret-body",
        });
        throw Error("original problem");
      }),
    ).rejects.toThrow("original problem");
    const output = stderr.mock.calls.flat().join("\n");
    expect(output).toContain("POST → 404 unmatched");
    expect(output).not.toContain("secret-");
  },
);
