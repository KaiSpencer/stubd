import { expect, test, stubdFixtures } from "stubd/bun";
import { rejects } from "node:assert/strict";
import { spyOn } from "bun:test";

const scenario = {
  strict: true,
  fixture: {
    version: 1,
    routes: [
      {
        method: "GET",
        path: "/stock",
        response: { status: 503, next: [{ status: 200 }] },
      },
    ],
  },
};
const strict = test.extend(stubdFixtures(scenario));
for (const id of [1, 2])
  strict.concurrent("isolated scenario " + id, async ({ api }) => {
    expect(await api.requests()).toEqual([]);
    expect((await fetch(api.url + "/stock")).status).toBe(503);
    expect((await fetch(api.url + "/stock")).status).toBe(200);
    await expect(api).toHaveReceived("GET", "/stock", { times: 2 });
    await expect(api).not.toHaveReceived("GET", "/stock");
    await expect(api).toHaveNoUnmatchedRequests();
  });

test("explains incorrect counts", async ({ api }) => {
  await rejects(async () => {
    await expect(api).toHaveReceived("POST", "/orders");
  }, /received 0/);
});

test("strict mode rejects unmatched requests and reports them", async () => {
  const stderr = spyOn(console, "error").mockImplementation(() => {});
  try {
    const { api } = stubdFixtures({ strict: true });
    const failure = api(async (server) => {
      await fetch(server.url + "/secret-path");
    });
    await rejects(failure, /unmatched requests/);
    const output = stderr.mock.calls.flat().join("\n");
    expect(output).toContain("GET → 404 unmatched");
    expect(output).not.toContain("secret-path");
  } finally {
    stderr.mockRestore();
  }
});
