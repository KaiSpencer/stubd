import { expect } from "bun:test";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import type { shell } from "./shell";
export function mcp(cli: ReturnType<typeof shell>) {
  const p = cli.spawn("mcp");
  const lines = createInterface({ input: Readable.from(p.stdout) })[
    Symbol.asyncIterator
  ]();
  let id = 0;
  const stderr = new Response(p.stderr).text();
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
  const initialize = async () => {
    await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    await rpc("notifications/initialized", {}, true);
  };
  const close = async () => {
    const force = setTimeout(() => p.kill("SIGKILL"), 2000);
    try {
      p.stdin.end();
      expect(await p.exited, await stderr).toBe(0);
    } finally {
      clearTimeout(force);
      if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
      await p.exited;
    }
  };
  return { initialize, call, rpc, close };
}
