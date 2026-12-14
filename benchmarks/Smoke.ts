import assert from "node:assert/strict";
import { stub } from "../packages/stubd/src";

const start = performance.now();
const api = await stub();
try {
  const route = await api.get("/bench", { text: "ok" });
  const probe = async () =>
    assert.equal(await (await fetch(route.url)).text(), "ok");
  await probe();
  const ready = performance.now();
  const requests = 1000;
  for (let i = 0; i < requests; i += 10)
    await Promise.all(Array.from({ length: 10 }, probe));
  const end = performance.now();
  await api.close();
  console.log(
    JSON.stringify({
      firstResponseMs: ready - start,
      requests,
      concurrency: 10,
      requestsPerSecond: (requests * 1000) / (end - ready),
      closeMs: performance.now() - end,
      rssBytes: process.memoryUsage().rss,
    }),
  );
} finally {
  await api.close();
}
