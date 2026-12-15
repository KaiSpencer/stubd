import assert from "node:assert/strict";
import { cpus, release } from "node:os";
import { stub } from "stubd";
import { disposal, registration } from "../tests/e2e/Protocol";
import { percentiles, workload, type Result } from "./Metrics";

const config = workload(process.argv.includes("--full"));
const metrics: Record<string, number> = {};
const now = () => performance.now();

function command(args: string[], session = crypto.randomUUID()) {
  const start = now();
  const child = Bun.spawnSync([process.execPath, ...args], {
    cwd: import.meta.dir,
    env: { ...process.env, STUBD_SESSION: session },
    timeout: 15000,
  });
  const ms = now() - start;
  assert.equal(child.exitCode, 0, child.stderr.toString());
  return { ms, out: child.stdout.toString() };
}

async function check(url: string, expected: string, init?: RequestInit) {
  const response = await fetch(url, init);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), expected);
}

async function processes() {
  const cold = [],
    warm = [],
    sdk: number[] = [],
    effect: number[] = [];
  for (let i = 0; i < config.processes; i++) {
    for (const [name, samples] of [
      ["stubd", sdk],
      ["stubd/effect", effect],
    ] as const) {
      samples.push(command(["-e", `await import("${name}")`]).ms);
    }
    const session = crypto.randomUUID();
    const cli = (...args: string[]) =>
      command(["../apps/cli/src/main.ts", ...args, "--format=json"], session);
    const get = (port: number, path: string) => {
      const { ms, out } = cli("get", `:${port}/${path}`, "--text", path);
      return { ms, route: registration(JSON.parse(out)) };
    };
    const first = get(0, "cold");
    try {
      cold.push(first.ms);
      await check(first.route.url, "cold");
      const second = get(first.route.port, "warm");
      warm.push(second.ms);
      assert.equal(second.route.port, first.route.port);
      await check(second.route.url, "warm");
    } finally {
      const stop = cli("stop", ":" + first.route.port);
      assert.equal(disposal(JSON.parse(stop.out)).action, "stopped");
    }
  }
  for (const [name, values] of Object.entries({ cold, warm, sdk, effect }))
    metrics[`process.${name}.p50Ms`] = percentiles(values).p50Ms;
}

async function measure(
  name: string,
  probe: () => Promise<void>,
  concurrency = 1,
) {
  for (let i = 0; i < config.warmup; i++) await probe();
  const samples: number[] = [];
  const start = now();
  await Promise.all(
    Array.from({ length: concurrency }, async (_, worker) => {
      for (let i = worker; i < config.requests; i += concurrency) {
        const sent = now();
        await probe();
        samples.push(now() - sent);
      }
    }),
  );
  const elapsed = now() - start;
  assert.equal(samples.length, config.requests);
  metrics[name + ".requests/s"] = (samples.length * 1000) / elapsed;
  for (const [key, value] of Object.entries(percentiles(samples)))
    metrics[name + "." + key] = value;
}

async function lifecycle() {
  const first = [],
    close = [];
  metrics["lifecycle.before.rssBytes"] = process.memoryUsage().rss;
  for (let i = 0; i < config.cycles; i++) {
    const start = now();
    await using api = await stub();
    const route = await api.get("/bench", { text: "ok" });
    await check(route.url, "ok");
    const ready = now();
    first.push(ready - start);
    await api.close();
    close.push(now() - ready);
  }
  metrics["lifecycle.after.rssBytes"] = process.memoryUsage().rss;
  metrics["lifecycle.firstResponse.p50Ms"] = percentiles(first).p50Ms;
  metrics["lifecycle.close.p50Ms"] = percentiles(close).p50Ms;
}

async function routes(count: number) {
  await using api = await stub();
  const start = now();
  for (let i = 0; i < count; i++) await api.get("/r/" + i, { text: String(i) });
  metrics[`routes.${count}.registerMs`] = now() - start;
  const last = String(count - 1);
  const probe = () => check(api.url + "/r/" + last, last);
  await measure("routes." + count, probe);
  if (count === 1)
    for (const n of config.concurrency.slice(1))
      await measure("concurrency." + n, probe, n);
}

async function matching() {
  await using api = await stub();
  await api.get("/:group/:id/:item", { text: "fallback" });
  await api.get("/orders/:id/:item", { text: "order" });
  await api.get("/orders/:id/items", { text: "items" });
  await measure("templates", () =>
    check(api.url + "/orders/42/items", "items"),
  );
  const json = { order: { id: 42, items: [1, 2, 3] } };
  const route = await api.post(
    "/json",
    { json: { ok: true } },
    { jsonExact: json },
  );
  const init = {
    method: "POST",
    body: JSON.stringify(json),
    headers: { "content-type": "application/json" },
  };
  const post = () => check(route.url, '{"ok":true}', init);
  await measure("json", post);
  await api.capture(true);
  await measure("json.capture", post);
  await api.clear();
  for (let i = 0; i < config.history; i++) await post();
  await measure("history.filter", async () => {
    assert.equal(
      (await api.requests({ path: "/json", json })).length,
      config.history,
    );
  });
}

await processes();
await lifecycle();
for (const count of config.routes) await routes(count);
await matching();
console.log(
  JSON.stringify(
    {
      sha:
        process.env["BENCH_SHA"] ??
        Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim(),
      environment: {
        bun: Bun.version + "+" + Bun.revision,
        os: process.platform + " " + release(),
        arch: process.arch,
        cpu: cpus()[0]?.model ?? "unknown",
        cores: String(cpus().length),
      },
      workload: config,
      metrics,
    } satisfies typeof Result.Type,
    null,
    2,
  ),
);
