import { resolve } from "node:path";
import { expect } from "bun:test";

export function shell(overrides: Record<string, string> = {}) {
  const session = crypto.randomUUID();
  const executable = process.env["STUBD_BIN"];
  const cmd = executable
    ? [resolve(executable)]
    : [process.execPath, resolve("apps/cli/src/main.ts")];
  const env = {
    ...process.env,
    PATH: process.env["STUBD_TEST_PATH"] ?? process.env["PATH"],
    STUBD_SESSION: session,
    ...overrides,
  };
  const spawn = (...args: string[]) =>
    Bun.spawn([...cmd, ...args], {
      env,
      cwd: "/tmp",
      stdout: "pipe",
      stderr: "pipe",
      stdin: "pipe",
      timeout: 15000,
    });
  const invoke = async (code: number, ...args: string[]) => {
    const p = spawn(...args);
    const [status, out, err] = await Promise.all([
      p.exited,
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
    ]);
    expect(status, err + out).toBe(code);
    expect(err).toBe("");
    return JSON.parse(out);
  };
  const get = async (port: number, path: string, text: string) =>
    invoke(0, "get", ":" + port + path, "--text", text, "--format", "json");
  const stop = async (port: number) =>
    invoke(0, "stop", ":" + port, "--format", "json");
  return { session, spawn, invoke, get, stop };
}
