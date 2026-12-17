import { RunReport } from "../../apps/cli/src/RunReport";
import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, renameSync } from "node:fs";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { Schema } from "effect";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Started } from "../../packages/core/src";
import { toolSuccess } from "../e2e/Protocol";
import { closed } from "../contracts/http";
import { ownDaemon } from "./daemon";
import { mcp } from "./mcp";
import { shell } from "./shell";

const started = Schema.decodeUnknownSync(Started);
const fixture = (text: string) => ({
  version: 1,
  routes: [{ method: "GET", path: "/:id", name: "user", response: { text } }],
});
function workspace() {
  const root = mkdtempSync("/tmp/stubd-fixture-");
  const file = root + "/api.json";
  return {
    file,
    [Symbol.dispose]: () => rmSync(root, { recursive: true, force: true }),
  };
}
test("CLI and MCP validate and export the same fixture and reject a port conflict", async () => {
  using dir = workspace();
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const agent = mcp(cli);
  try {
    await agent.initialize();
    const data = fixture("hello {{params.id}}");
    await Bun.write(dir.file, JSON.stringify(data));
    expect(
      await cli.invoke(0, "validate", dir.file, "--format=json"),
    ).toMatchObject({ count: 1 });
    expect(toolSuccess(await agent.call("validate", data))).toMatchObject({
      count: 1,
    });
    const { port, url } = started(
      toolSuccess(await agent.call("start", { fixture: data, port: 0 })),
    );
    const target = ":" + port;
    expect(await (await fetch(url + "/42")).text()).toBe("hello 42");
    expect(
      await cli.invoke(
        2,
        "start",
        dir.file,
        "--port",
        String(port),
        "--format=json",
      ),
    ).toMatchObject({ code: "PORT_IN_USE" });
    expect(await cli.invoke(0, "export", target)).toEqual(
      toolSuccess(await agent.call("export", { port })),
    );
    await cli.stop(port);
    await closed(url);
  } finally {
    await agent.close();
  }
}, 15000);

test("CLI rejects stale revisions, merges and resets a rule before MCP removes it", async () => {
  using dir = workspace();
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const agent = mcp(cli);
  try {
    await agent.initialize();
    const data = fixture("hello {{params.id}}");
    await Bun.write(dir.file, JSON.stringify(data));
    const { port, url } = started(
      toolSuccess(await agent.call("start", { fixture: data, port: 0 })),
    );
    const target = ":" + port;
    expect(
      toolSuccess(
        await agent.call("apply", { port, fixture: fixture("updated") }),
      ),
    ).toMatchObject({ updated: 1 });
    expect(
      await cli.invoke(
        2,
        "apply",
        target,
        dir.file,
        "--revision",
        "1",
        "--format=json",
      ),
    ).toMatchObject({ issues: [{ code: "REVISION_CONFLICT" }] });
    expect(
      await cli.invoke(
        0,
        "apply",
        target,
        dir.file,
        "--merge",
        "--format=json",
      ),
    ).toMatchObject({ updated: 1 });
    expect(
      await cli.invoke(
        0,
        "reset",
        target,
        "--name",
        "user",
        "--clear",
        "--format=json",
      ),
    ).toMatchObject({ count: 1 });
    expect(
      toolSuccess(await agent.call("remove", { port, name: "user" })),
    ).toMatchObject({ ruleId: "r1" });
    expect((await fetch(url + "/42")).status).toBe(404);
    await cli.stop(port);
    await closed(url);
  } finally {
    await agent.close();
  }
}, 15000);
const lines = (stream: ReadableStream<Uint8Array>) =>
  createInterface({ input: Readable.from(stream) })[Symbol.asyncIterator]();
test("watch keeps the last valid fixture across broken edits, reloads a rename and stops on SIGTERM", async () => {
  using dir = workspace();
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  await Bun.write(dir.file, JSON.stringify(fixture("before")));
  const proc = cli.spawn("start", dir.file, "--watch", "--format=json");
  try {
    const out = lines(proc.stdout),
      err = lines(proc.stderr);
    const { url } = started(JSON.parse(String((await out.next()).value)));
    const read = () => fetch(url + "/42").then((r) => r.text());
    expect(await read()).toBe("before");
    await Bun.write(dir.file, "{");
    expect((await err.next()).value).toContain("Keeping previous");
    expect(await read()).toBe("before");
    await Bun.write(dir.file + ".tmp", JSON.stringify(fixture("after")));
    renameSync(dir.file + ".tmp", dir.file);
    expect((await out.next()).value).toContain("Applied");
    expect(await read()).toBe("after");
    proc.kill("SIGTERM");
    await proc.exited;
    await closed(url);
  } finally {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill();
    await proc.exited;
  }
}, 19000);
for (const code of [0, 7])
  test(`run passes argv and URLs to an isolated child and preserves exit code ${code}`, async () => {
    using dir = workspace();
    await Bun.write(dir.file, JSON.stringify(fixture("ok")));
    const cli = shell();
    const result = await cli.run(
      "run",
      dir.file,
      "--env",
      "INVENTORY_URL",
      "--",
      "node",
      "--input-type=module",
      "-e",
      `
 const url=process.env.INVENTORY_URL;
 console.log(url);
 if(process.argv[1]!=="a b;$HOME"||url!==process.env.STUBD_URL||new URL(url).port!==process.env.STUBD_PORT||await (await fetch(url+"/item")).text()!=="ok")throw Error("invalid environment");
 process.exitCode=${code};`,
      "a b;$HOME",
    );
    expect(result.status, result.err).toBe(code);
    await closed(result.out.trim());
  }, 12000);

test("interrupting run closes the temporary HTTP listener and terminates the child", async () => {
  using dir = workspace();
  await Bun.write(dir.file, JSON.stringify(fixture("ok")));
  const child = shell().spawn(
    "run",
    dir.file,
    "--",
    "node",
    "-e",
    'process.on("SIGTERM",()=>{console.log("terminated"); process.exit(0)});setInterval(()=>{},1000);console.log(process.env.STUBD_URL)',
  );
  try {
    const out = lines(child.stdout);
    const url = String((await out.next()).value);
    expect(await (await fetch(url + "/hello")).text()).toBe("ok");
    child.kill("SIGTERM");
    await child.exited;
    expect((await out.next()).value).toBe("terminated");
    await closed(url);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await child.exited;
  }
}, 19000);

async function runOrders(body: string, ...flags: string[]) {
  using dir = workspace();
  const route = { method: "POST", path: "/orders", response: { status: 404 } };
  await Bun.write(
    dir.file,
    JSON.stringify({
      version: 1,
      routes: [
        { ...route, expect: { times: 0 } },
        {
          ...route,
          name: "create",
          priority: 1,
          match: { json: { id: 42 } },
          response: { status: 503, next: [{ status: 201 }] },
          expect: { times: 2 },
        },
      ],
    }),
  );
  return await shell().run(
    "run",
    dir.file,
    ...flags,
    "--",
    "node",
    "--input-type=module",
    "-e",
    `
    const url=process.env.STUBD_URL;
    console.log(url);
    const post=(id)=>fetch(url+"/orders",{method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({id})});
    ${body}`,
  );
}

test("run checks the winning order route across retries", async () => {
  const pass = await runOrders(
    "if((await post(42)).status!==503||(await post(42)).status!==201)throw Error()",
    "--strict",
  );
  expect(pass.status, pass.err).toBe(0);
  expect(pass.err).toContain("PASS POST create: expected 2, received 2");
  await closed(pass.out.trim());
}, 15000);

test("run reports all failed order checks without private values", async () => {
  const fail = await runOrders(
    'await post(42); await post("private"); await fetch(url+"/private")',
    "--strict",
  );
  expect(fail.status, fail.err).toBe(2);
  expect(fail.err).toContain("FAIL POST routes[0]: expected 0, received 1");
  expect(fail.err).toContain(
    "FAIL POST create: expected 2, received 1 (last response 503)",
  );
  expect(fail.err).toContain("FAIL unmatched requests: expected 0, received 1");
  expect(fail.err).toContain("Last rejected candidate: JSON mismatch: $.id");
  expect(fail.err).toContain(
    "Last unmatched request: No rule for this method and path",
  );
  expect(fail.err).not.toContain("private");
  await closed(fail.out.trim());
}, 15000);

test("run fails when an expected order is missing", async () => {
  expect((await runOrders("")).status).toBe(2);
}, 15000);

test("run preserves a child failure when an expected order is missing", async () => {
  expect((await runOrders("process.exitCode=7")).status).toBe(7);
}, 15000);

async function runUnmatched(
  data: ReturnType<typeof fixture>,
  body: string,
  ...flags: string[]
) {
  using dir = workspace();
  await Bun.write(dir.file, JSON.stringify(data));
  return await shell().run(
    "run",
    dir.file,
    ...flags,
    "--",
    "node",
    "--input-type=module",
    "-e",
    `
    const url=process.env.STUBD_URL;
    await fetch(url+"/not/matched");
    ${body}`,
  );
}

for (const strict of [false, true]) {
  test(`run handles unmatched requests without expectations (strict=${strict})`, async () => {
    const result = await runUnmatched(
      fixture("ok"),
      "",
      ...(strict ? ["--strict"] : []),
    );
    expect(result.status, result.err).toBe(strict ? 2 : 0);
  }, 15000);
}

test("run keeps counts after eviction", async () => {
  const data = fixture("ok");
  const counted = {
    ...data,
    routes: data.routes.map((route) => ({ ...route, expect: { times: 101 } })),
  };
  const result = await runUnmatched(
    counted,
    'for(let i=0;i<101;i++)await (await fetch(url+"/item")).text()',
    "--strict",
  );
  expect(result.status, result.err).toBe(2);
  expect(result.err).toContain("PASS GET user: expected 101, received 101");
  expect(result.err).toContain(
    "FAIL unmatched requests: expected 0, received 1",
  );
}, 15000);

async function runJsonReport(value: string, code: number) {
  using dir = workspace();
  await Bun.write(
    dir.file,
    JSON.stringify({
      version: 1,
      routes: [
        {
          method: "GET",
          path: "/items/:id",
          name: "lookup",
          match: { headers: { "X-Attempt": "configured-private" } },
          expect: { times: 1 },
          response: { status: 204 },
        },
      ],
    }),
  );
  return await shell().run(
    "run",
    dir.file,
    "--strict",
    "--format=json",
    "--",
    "node",
    "--input-type=module",
    "-e",
    `
    console.log("child stdout");
    console.error("child stderr");
    await fetch(process.env.STUBD_URL+"/items/private?token=private",{headers:{"X-Attempt":process.argv[1]}});
    process.exitCode=${code}`,
    value,
  );
}

test("run emits one JSON report, separates child output and explains header mismatches without values", async () => {
  const fail = await runJsonReport("private", 0);
  expect(fail.status, fail.err).toBe(2);
  expect(fail.err).toContain("child stdout");
  expect(fail.err).toContain("child stderr");
  expect(fail.out).not.toContain("private");
  const schema = await shell().invoke(0, "describe", "run");
  const validate = new Ajv2020().compile(
    Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
      schema,
    ),
  );
  expect(validate(JSON.parse(fail.out))).toBe(true);
  expect(JSON.parse(fail.out)).toEqual({
    _tag: "RunReport",
    childExitCode: 0,
    exitCode: 2,
    checks: [
      {
        _tag: "Route",
        index: 0,
        method: "GET",
        name: "lookup",
        expected: 1,
        actual: 0,
        passed: false,
        mismatch: "Header mismatch: x-attempt",
      },
      {
        _tag: "Unmatched",
        expected: 0,
        actual: 1,
        passed: false,
        lastStatus: 404,
        mismatch: "r1 Header mismatch: x-attempt",
      },
    ],
  });
}, 15000);

test("run reports matching headers and no unmatched requests in JSON", async () => {
  const pass = await runJsonReport("configured-private", 0);
  expect(pass.status, pass.err).toBe(0);
  expect(JSON.parse(pass.out)).toMatchObject({
    exitCode: 0,
    checks: [
      { passed: true, actual: 1, lastStatus: 204 },
      { passed: true, actual: 0 },
    ],
  });
}, 15000);

test("run reports a failing child exit code in JSON", async () => {
  const child = await runJsonReport("private", 7);
  expect(child.status, child.err).toBe(7);
  expect(JSON.parse(child.out)).toMatchObject({
    childExitCode: 7,
    exitCode: 7,
  });
}, 15000);

test("a valid initial attempt is not reported as a malformed retry", async () => {
  using dir = workspace();
  await Bun.write(
    dir.file,
    JSON.stringify({
      version: 1,
      routes: ["initial", "retry"].map((name, index) => ({
        method: "POST",
        path: "/handler",
        name,
        match: { headers: { "x-attempt": String(index + 1) } },
        expect: { times: 1 },
        response: { status: index ? 204 : 503 },
      })),
    }),
  );
  const result = await shell().run(
    "run",
    dir.file,
    "--strict",
    "--",
    "node",
    "--input-type=module",
    "-e",
    'await fetch(process.env.STUBD_URL+"/handler",{method:"POST",headers:{"x-attempt":"1"}})',
  );
  expect(result.status, result.err).toBe(2);
  expect(result.err).toContain("FAIL POST retry: expected 1, received 0");
  expect(result.err).not.toContain("Header mismatch");
});

test("run fails when the client retries too quickly despite the correct count", async () => {
  using dir = workspace();
  const cli = shell();
  await Bun.write(
    dir.file,
    JSON.stringify({
      version: 1,
      routes: [
        {
          method: "GET",
          path: "/stock",
          expect: { times: 2, minIntervalMs: 60000 },
          response: { status: 429, next: [{ status: 200 }] },
        },
      ],
    }),
  );
  const result = await cli.run(
    "run",
    dir.file,
    "--format=json",
    "--",
    "node",
    "--input-type=module",
    "-e",
    `
    for (const status of [429, 200]) {
      if ((await fetch(process.env.STUBD_URL + "/stock")).status !== status) process.exit(1);
    }`,
  );
  expect(result.status, result.err).toBe(2);
  const report = Schema.decodeUnknownSync(RunReport)(JSON.parse(result.out));
  expect(report).toMatchObject({
    childExitCode: 0,
    exitCode: 2,
    checks: [
      {
        actual: 2,
        expected: 2,
        passed: false,
        minIntervalMs: 60000,
        lastStatus: 200,
      },
    ],
  });
  const route = report.checks[0];
  if (route?._tag !== "Route") throw new Error("Missing route check");
  expect(route.shortestIntervalMs).toBeLessThan(60000);
});

test("import, lint, explain and check share CLI and MCP results", async () => {
  using dir = workspace();
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const agent = mcp(cli);
  try {
    await agent.initialize();
    const doc = {
      openapi: "3.0.3",
      info: { title: "Shop", version: "1" },
      paths: {
        "/orders/{id}": {
          get: {
            responses: {
              "200": {
                description: "ok",
                content: { "application/json": { example: { ok: true } } },
              },
            },
          },
        },
      },
    };
    await Bun.write(dir.file, JSON.stringify(doc));
    const imported = await cli.invoke(
      0,
      "import-openapi",
      dir.file,
      "--format=json",
    );
    expect(toolSuccess(await agent.call("importOpenApi", doc))).toEqual(
      imported,
    );
    const fixture = {
      version: 1,
      routes: [
        {
          name: "login",
          path: "/login",
          method: "POST",
          response: { status: 204, setState: "ready" },
        },
        {
          name: "download",
          path: "/orders/:id",
          method: "GET",
          match: { state: "ready" },
          expect: { times: 1, after: "login" },
          response: { stream: { chunks: ["ready"], sse: true } },
        },
      ],
    };
    await Bun.write(dir.file, JSON.stringify(fixture));
    expect(toolSuccess(await agent.call("lint", fixture))).toEqual(
      await cli.invoke(0, "lint", dir.file, "--format=json"),
    );
    const { url, port } = started(
      toolSuccess(await agent.call("start", { port: 0, fixture })),
    );
    const target = ":" + port;
    try {
      expect((await fetch(url + "/orders/private")).status).toBe(404);
      const why = await cli.invoke(
        0,
        "explain",
        target,
        "--unmatched",
        "--format=json",
      );
      expect(why).toEqual(
        toolSuccess(await agent.call("explain", { port, matched: false })),
      );
      expect(JSON.stringify(why)).not.toContain("private");
      expect(JSON.stringify(why)).toContain("Scenario state mismatch");
      await fetch(url + "/login", { method: "POST" });
      expect(await (await fetch(url + "/orders/1")).text()).toBe(
        "data: ready\n\n",
      );
      expect(
        await cli.invoke(0, "check", target, "--format=json"),
      ).toMatchObject({ exitCode: 0 });
      expect(
        await cli.invoke(2, "check", target, "--strict", "--format=json"),
      ).toEqual(toolSuccess(await agent.call("check", { port, strict: true })));
    } finally {
      await cli.stop(port);
    }
  } finally {
    await agent.close();
  }
}, 15000);
test("a slow mock cannot satisfy response-relative retry backoff", async () => {
  using dir = workspace();
  const cli = shell();
  await Bun.write(
    dir.file,
    JSON.stringify({
      version: 1,
      routes: [
        {
          method: "GET",
          path: "/",
          response: {
            status: 429,
            delayMs: 300,
            headers: { "Retry-After": "1" },
            next: [{ status: 200 }],
          },
          expect: { times: 2, minIntervalMs: 250, backoffMs: [1000] },
        },
      ],
    }),
  );
  const result = await cli.invoke(
    2,
    "run",
    dir.file,
    "--format=json",
    "--env",
    "SHOP_URL",
    "--",
    process.execPath,
    "-e",
    "await fetch(process.env.SHOP_URL);await fetch(process.env.SHOP_URL)",
  );
  expect(result).toMatchObject({
    childExitCode: 0,
    exitCode: 2,
    checks: [
      { actual: 2, failedRetry: 1, requiredWaitMs: 1000, passed: false },
    ],
  });
}, 10000);

test("run reports a changed retry header without disclosing either value", async () => {
  using dir = workspace();
  const cli = shell();
  await Bun.write(
    dir.file,
    JSON.stringify({
      version: 1,
      routes: [
        {
          method: "POST",
          path: "/",
          response: { status: 503, next: [{ status: 201 }] },
          expect: { times: 2, sameHeaders: ["Idempotency-Key"] },
        },
      ],
    }),
  );
  const child = [
    "--",
    process.execPath,
    "-e",
    `
    for (const key of ["private-first","private-second"]) {
      await fetch(process.env.STUBD_URL,{method:"POST",headers:{"idempotency-key":key}})
    }`,
  ];
  const report = await cli.invoke(
    2,
    "run",
    dir.file,
    "--format=json",
    ...child,
  );
  expect(report).toMatchObject({
    childExitCode: 0,
    checks: [
      {
        actual: 2,
        lastStatus: 201,
        passed: false,
        consistencyFailure: {
          attempt: 2,
          reason: "Changed header",
          header: "Idempotency-Key",
        },
      },
    ],
  });
  expect(JSON.stringify(report)).not.toContain("private-");
  const result = await cli.run("run", dir.file, ...child);
  expect(result.status).toBe(2);
  expect(result.err).toContain("Attempt 2: Changed header Idempotency-Key");
  expect(result.err + result.out).not.toContain("private-");
}, 10000);
