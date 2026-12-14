import { expect, test } from "bun:test";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { contract, closed } from "../contracts/http";
import { shell } from "./shell";

test("MCP discovery, real HTTP, structured failures and shared CLI ownership", async () => {
  const cli = shell();
  const p = cli.spawn("mcp");
  const lines = createInterface({ input: Readable.from(p.stdout) })[
    Symbol.asyncIterator
  ]();
  let id = 0,
    port = 0;
  const rpc = async (method: string, params: object, notify = false) => {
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
    const line = await lines.next();
    expect(line.done).toBeFalsy();
    const reply = JSON.parse(line.value!);
    expect(reply).toMatchObject({ id, jsonrpc: "2.0" });
    expect(reply.error).toBeUndefined();
    return reply.result;
  };
  const call = (name: string, args: object) =>
    rpc("tools/call", { name, arguments: args });
  try {
    await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    await rpc("notifications/initialized", {}, true);
    expect((await rpc("tools/list", {})).tools).toEqual(
      (await cli.invoke(0, "describe")).tools,
    );
    const bad = await call("get", { port: 0, path: "/../", text: "bad" });
    expect(bad.isError).toBeTrue();
    expect(JSON.parse(bad.content[0].text)).toMatchObject({
      _tag: "InvalidTarget",
      code: "INVALID_TARGET",
    });
    const malformed = await call("get", {
      port: 65536,
      path: "//hello",
      extra: "sensitive payload",
    });
    expect(malformed.isError).toBeTrue();
    expect(malformed.content[0].text).not.toContain("sensitive payload");
    const issues = JSON.parse(malformed.content[0].text).issues;
    expect(issues.map((i: { path: string[] }) => i.path[0])).toEqual(
      expect.arrayContaining(["port", "path", "text", "extra"]),
    );
    await contract(async (path, text) => {
      const reply = await call("get", { port, path, text });
      const result = reply.structuredContent;
      port = result.port;
      expect(result).toEqual(JSON.parse(reply.content[0].text));
      return result;
    });
    expect((await cli.get(port, "/other", "second")).action).toBe("unchanged");
    expect((await call("stop", { port })).structuredContent.action).toBe(
      "stopped",
    );
    await closed("http://127.0.0.1:" + port);
    port = 0;
  } finally {
    p.stdin.end();
    if (port) await cli.stop(port);
    expect(await p.exited, await new Response(p.stderr).text()).toBe(0);
  }
}, 20000);
