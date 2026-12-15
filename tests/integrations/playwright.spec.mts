import { test as base } from "@playwright/test";
import {
  test,
  expect,
  stubdFixtures,
  type StubdFixtures,
} from "stubd/playwright";
import { createServer } from "node:http";
import { once } from "node:events";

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
strict("browser upstream", async ({ api, page, tenant }) => {
  expect(tenant).toBe("shop");
  const app = createServer((_req, res) => {
    void fetch(api.url + "/items").then(
      (response) =>
        res.end(response.status === 503 ? "Unavailable" : "Available"),
      () => res.end("Network error"),
    );
  });
  app.listen(0, "127.0.0.1");
  try {
    await once(app, "listening");
    const address = app.address();
    if (!address || typeof address === "string") throw Error("missing address");
    await page.goto("http://127.0.0.1:" + address.port);
    await expect(page.locator("body")).toHaveText("Unavailable");
    await expect(api).toHaveReceived("GET", "/items");
    await expect(api).not.toHaveReceived("GET", "/items", { times: 2 });
    await expect(api).toHaveNoUnmatchedRequests();
  } finally {
    app.close();
    app.closeAllConnections();
  }
});
test("permissive", async ({ api }) => {
  await fetch(api.url + "/miss");
  await expect(api).not.toHaveNoUnmatchedRequests();
});
test.skip("skip", ({ api }) => Promise.reject(Error(api.url)));
test.describe("retries", () => {
  test.describe.configure({ retries: 1 });
  strict("retry", async ({ api }, info) => {
    expect((await fetch(api.url + "/items")).status).toBe(503);
    if (!info.retry) throw Error("retry me");
  });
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

strict(
  "strict mode rejects an unmatched request at teardown",
  async ({ api }) => {
    await fetch(api.url + "/miss");
    test.fail();
  },
);

base(
  "attaches redacted diagnostics without replacing the failure",
  async ({}, info) => {
    const { api } = stubdFixtures({ strict: true });
    await expect(
      api(
        {},
        async (server) => {
          await server.capture(true, { query: true, headers: ["X-Test"] });
          await fetch(server.url + "/secret-path?q=secret-query", {
            method: "POST",
            headers: { "X-Test": "secret-header" },
            body: "secret-body",
          });
          throw Error("original problem");
        },
        info,
      ),
    ).rejects.toThrow("original problem");
    const output = info.attachments
      .find((a) => a.name === "stubd requests")
      ?.body?.toString();
    expect(output).toContain("POST → 404 unmatched");
    expect(output).not.toContain("secret-");
  },
);
