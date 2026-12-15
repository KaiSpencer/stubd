import { Schema } from "effect";
import { expect } from "bun:test";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import type { shell } from "./shell";
const envelope = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.Number,
    jsonrpc: Schema.Literal("2.0"),
    result: Schema.Unknown,
    error: Schema.optionalKey(Schema.Unknown),
  }),
);
export function mcp(cli: ReturnType<typeof shell>) {
  const p = cli.spawn("mcp");
  const lines = createInterface({ input: Readable.from(p.stdout) })[
    Symbol.asyncIterator
  ]();
  let id = 0;
  const stderr = new Response(p.stderr).text();
  const rpc = async (method: string, params: object, notify = false) => {
    await p.stdin.write(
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
    if (line.done) throw new Error("MCP closed before replying");
    const reply = envelope(JSON.parse(line.value));
    expect(reply).toMatchObject({ id, jsonrpc: "2.0" });
    expect(reply.error).toBeUndefined();
    return reply.result;
  };
  const call = (name: string, args: object) =>
    rpc("tools/call", { name, arguments: args });
  const initialize = async () => {
    const result = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    await rpc("notifications/initialized", {}, true);
    return result;
  };
  const close = async () => {
    const force = setTimeout(() => p.kill("SIGKILL"), 2000);
    try {
      await p.stdin.end();
      expect(await p.exited, await stderr).toBe(0);
    } finally {
      clearTimeout(force);
      if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
      await p.exited;
    }
  };
  return { initialize, call, rpc, close };
}
