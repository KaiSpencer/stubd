import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, renameSync } from "node:fs";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { Schema } from "effect";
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
test("CLI and MCP share fixture operations, validation, revision conflicts and export", async () => {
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
test("run passes argv and URLs to an isolated child and preserves the exit code", async () => {
  using dir = workspace();
  await Bun.write(dir.file, JSON.stringify(fixture("ok")));
  const cli = shell();
  for (const code of [0, 7]) {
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
  }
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
