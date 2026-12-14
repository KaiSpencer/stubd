import { test, expect } from "bun:test";
import { client, freePort, command } from "./helpers";
import { Journal } from "../src/journal";
import { Effect } from "effect";

test("MCP exchanges JSON-RPC over stdio and shares the CLI's session and verdict", async () => {
  const { spawn, json, run } = client();
  const p = spawn("mcp");
  const reader = p.stdout.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "",
    id = 0;
  async function rpc(method: string, params: object, notify = false) {
    p.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        method,
        params,
        ...(notify ? {} : { id: ++id }),
      }) + "\n",
    );
    await p.stdin.flush();
    if (notify) return;
    while (!buffer.includes("\n")) {
      const r = await reader.read();
      if (r.done)
        throw Error("MCP stopped: " + (await new Response(p.stderr).text()));
      buffer += r.value;
    }
    const end = buffer.indexOf("\n");
    const response = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    expect(response.id).toBe(id);
    expect(response.error).toBeUndefined();
    return response.result;
  }
  async function call(name: string, args: object) {
    const reply = await rpc("tools/call", { name, arguments: args });
    const result = JSON.parse(reply.content[0].text);
    expect(!!reply.isError).toBe(result.code !== 0);
    return result;
  }
  try {
    await rpc("initialize", {
      protocolVersion: "2025-11-25",
      clientInfo: { name: "client", version: "1" },
      capabilities: {},
    });
    await rpc("notifications/initialized", {}, true);
    const { tools } = await rpc("tools/list", {});
    expect(tools.map((t: any) => t.name).sort()).toEqual([
      "assert",
      "diff",
      "inspect",
      "list",
      "requests",
      "reset",
      "route",
      "stop",
      "wait",
    ]);
    const target = { port: freePort(), path: "/payments", method: "POST" };
    const addr = ":" + target.port + target.path;
    expect(
      (await call("route", { ...target, sequence: [200], file: "/tmp/secret" }))
        .code,
    ).toBe(2);
    expect(
      (await call("route", { ...target, sequence: [503, 503, 200] })).code,
    ).toBe(0);
    const wait = call("wait", { ...target, count: 3, timeoutMs: 3000 });
    for (const key of ["A", "A", "B"]) {
      const res = await fetch("http://127.0.0.1" + addr, {
        method: "POST",
        headers: { "X-Key": key },
      });
      await res.text();
    }
    expect((await wait).data.count).toBe(3);
    const verdict = await call("assert", { ...target, sameHeader: "X-Key" });
    expect(verdict).toEqual(
      await json(1, "assert", "post", addr, "--same-header", "X-Key"),
    );
    expect(verdict.data.mismatch).toBe(3);
    expect((await call("reset", { port: target.port })).code).toBe(0);
    await json(0, "assert", "post", addr, "--count", "0");
    expect((await call("stop", {})).code).toBe(0);
  } finally {
    p.stdin.end();
    await run("stop");
  }
  expect(await p.exited).toBe(0);
  expect(await new Response(p.stderr).text()).toBe("");
}, 12000);

test("isolated runners inject distinct URLs, forward child status and tear down", async () => {
  const { run } = client();
  const runOnce = (status: number) =>
    run(
      "run",
      "--post",
      "/payments=" + status,
      "--env",
      "PAY_URL",
      "--",
      process.execPath,
      "-e",
      `
 const base=process.env.PAY_URL
 const r=await fetch(base+"/payments",{method:"POST"})
 console.log(base,r.status)
 process.exit(17)`,
    );
  const [a, b] = await Promise.all([runOnce(503), runOnce(201)]);
  for (const r of [a, b]) {
    expect(r.code, r.err).toBe(17);
    await expect(
      fetch(r.out.split(" ")[0], { keepalive: false }),
    ).rejects.toThrow();
  }
  expect(a.out.split(" ")[0]).not.toBe(b.out.split(" ")[0]);
  expect(a.out.trim().endsWith("503")).toBeTrue();
  expect(b.out.trim().endsWith("201")).toBeTrue();
}, 10000);

test("SIGTERM closes a disposable listener and its child", async () => {
  const { spawn } = client();
  const p = spawn(
    "run",
    "--post",
    "/a=200",
    "--env",
    "STUB_URL",
    "--",
    process.execPath,
    "-e",
    "console.log(process.env.STUB_URL);setInterval(()=>{},1000)",
  );
  const reader = p.stdout.getReader();
  const addr = new TextDecoder().decode((await reader.read()).value).trim();
  p.kill("SIGTERM");
  expect(await p.exited).toBe(143);
  expect((await reader.read()).done).toBeTrue();
  await expect(fetch(addr, { keepalive: false })).rejects.toThrow();
}, 10000);

test("reject invalid routes, durations and command options", async () => {
  const { json } = client();
  await json(2, "get", ":65536/a");
  await json(2, "get", ":2222/a", "--sequence", "200,invalid");
  await json(2, "get", ":2222/a", "--status", "200", "--disconnect");
  await json(2, "wait", "post", ":2222/a", "--timeout", "-1");
  await json(2, "get", ":2222/a", "--session", "../escape");
});

test("bounded history refuses unsupported negative assertions and reset keeps IDs monotonic", async () => {
  const j = new Journal(1),
    target = { port: 2222, path: "/", method: "POST" } as const;
  const add = () =>
    j.add({ ...target, headers: {}, intended: 503, query: false });
  add();
  add();
  expect(j.check({ ...target, count: 1 }).code).toBe(2);
  expect(j.check({ ...target, method: "GET", count: 0 }).code).toBe(2);
  expect(
    (await Effect.runPromise(j.wait({ ...target, count: 3, timeoutMs: 50 })))
      .code,
  ).toBe(2);
  expect(j.inspect(1).code).toBe(2);
  j.clear(2222);
  expect(j.check({ ...target, count: 0 }).code).toBe(0);
  expect(add().id).toBe(3);
});

test("disposable child can inspect its own isolated journal", async () => {
  const { run, session } = client();
  const r = await run(
    "run",
    "--post",
    "/payments=503",
    "--env",
    "PAY_URL",
    "--",
    process.execPath,
    "-e",
    `
 const addr=new URL(process.env.PAY_URL)
 await fetch(addr+"/payments",{method:"POST",body:"{}"})
 console.log(process.env.STUBD_SESSION)
 const result=Bun.spawnSync([...Bun.argv.slice(1),"assert","post",":"+addr.port+"/payments","--count","1"])
 console.log(result.stdout.toString())
 process.exit(result.exitCode)
 `,
    "--",
    ...command,
  );
  expect(r.code, r.err + r.out).toBe(0);
  expect(r.out).not.toContain(session);
  expect(r.out).toContain("PASS");
});

test("reset interrupts pending waits and discards retained header fingerprints", async () => {
  const j = new Journal(),
    target = { port: 2222, path: "/x", method: "GET" } as const;
  const wait = Effect.runPromise(
    j.wait({ ...target, count: 2, timeoutMs: 1000 }),
  );
  const attempt = j.add({
    ...target,
    headers: { authorization: "never-store-this-token" },
    intended: 200,
    query: false,
  });
  expect(JSON.stringify(attempt)).not.toContain("never-store-this-token");
  j.clear(2222);
  expect((await wait).code).toBe(2);
  expect(j.inspect(attempt.id).code).toBe(2);
});
