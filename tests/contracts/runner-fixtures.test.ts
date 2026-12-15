import { test, expect } from "bun:test";
import { rejects } from "node:assert/strict";
import { stub } from "stubd";
import { runFixture } from "../../packages/stubd/src/testing/Lifecycle.js";
import { matchers } from "../../packages/stubd/src/testing/Assertions.js";

test("strict mode explains rejected fields without including captured values and releases the port", async () => {
  let port = 0;
  let log = "";
  await rejects(
    runFixture(
      { strict: true },
      async (api) => {
        port = api.port;
        await api.get(
          "/private",
          { status: 200 },
          { headers: { "X-Test": "required-secret" } },
        );
        await api.capture(true, { headers: ["X-Test"], query: true });
        await fetch(api.url + "/private?key=query-secret", {
          headers: { "X-Test": "actual-secret" },
        });
        const result = await matchers.toHaveReceived(api, "GET", "/private");
        expect(result.pass).toBe(true);
      },
      () => false,
      (summary) => {
        log = summary;
        return Promise.resolve();
      },
    ),
    /unmatched requests/,
  );
  expect(log).toContain("Header mismatch");
  expect(log).not.toMatch(/secret|private/);
  expect(port).toBeGreaterThan(0);
  await using reopened = await stub(port);
  expect(port).toBe(reopened.port);
});

test("a reporting failure cannot replace the test error or prevent cleanup", async () => {
  let port = 0;
  const failure = Error("test failed");
  await rejects(
    runFixture(
      {},
      (api) => {
        port = api.port;
        return Promise.reject(failure);
      },
      () => false,
      () => Promise.reject(Error("attachment failed")),
    ),
    (error) => error === failure,
  );
  expect(port).toBeGreaterThan(0);
  await using reopened = await stub(port);
  expect(port).toBe(reopened.port);
});

test("strict mode cannot pass when the only unmatched request was evicted", async () => {
  await rejects(
    runFixture(
      { strict: true },
      async (api) => {
        await api.get("/ok", { status: 204 });
        await fetch(api.url + "/miss");
        for (let i = 0; i < 100; i++) await fetch(api.url + "/ok");
      },
      () => false,
      () => Promise.resolve(),
    ),
    { _tag: "HistoryIncomplete", dropped: 1 },
  );
});

test("invalid fixtures fail before handing a server to the test", async () => {
  let started = false;
  await rejects(
    runFixture(
      { fixture: { version: 999 } },
      () => {
        started = true;
        return Promise.resolve();
      },
      () => false,
      () => Promise.resolve(),
    ),
  );
  expect(started).toBe(false);
});
