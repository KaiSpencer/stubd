import { expect } from "bun:test";
import { resolve } from "node:path";
export const command = process.env.STUBD_BIN
  ? [resolve(process.env.STUBD_BIN)]
  : [process.execPath, resolve("src/cli.ts")];
export function freePort() {
  const srv = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const port = srv.port!;
  srv.stop(true);
  return port;
}
export function client() {
  const session = "t" + crypto.randomUUID();
  const env = { ...process.env, STUBD_SESSION: session };
  const spawn = (...args: string[]) =>
    Bun.spawn([...command, ...args], {
      env,
      cwd: "/tmp",
      stdout: "pipe",
      stderr: "pipe",
      stdin: "pipe",
      timeout: 10000,
    });
  async function run(...args: string[]) {
    const p = spawn(...args);
    const [code, out, err] = await Promise.all([
      p.exited,
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
    ]);
    return { code, out, err };
  }
  async function json(expected: number, ...args: string[]) {
    const r = await run(...args, "--format", "json");
    expect(r.err).toBe("");
    const result = JSON.parse(r.out);
    expect(r.code, r.out).toBe(expected);
    expect(result.code).toBe(expected);
    return result;
  }
  return { session, spawn, run, json };
}
