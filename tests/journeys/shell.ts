import { resolve } from "node:path";
import { expect } from "bun:test";
import { disposal, registration } from "../e2e/Protocol";

const uid = process.getuid?.();
if (uid === undefined) throw new Error("Process journeys require POSIX");
export const socketDir = "/tmp/stubd-" + uid;

export function shell(overrides: Record<string, string> = {}, cwd = "/tmp") {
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
      cwd,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "pipe",
      timeout: 15000,
    });
  const running = new Set<ReturnType<typeof spawn>>();
  const cancel = async () => {
    for (const p of running)
      if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
    await Promise.all([...running].map((p) => p.exited));
  };
  const run = async (...args: string[]) => {
    const p = spawn(...args);
    running.add(p);
    try {
      const [status, out, err] = await Promise.all([
        p.exited,
        new Response(p.stdout).text(),
        new Response(p.stderr).text(),
      ]);
      return { status, out, err };
    } finally {
      running.delete(p);
    }
  };
  const invoke = async (code: number, ...args: string[]) => {
    const { status, out, err } = await run(...args);
    // Startup journeys intentionally let the CLI launch its own daemon.
    // Capture a successful allocation before a stderr assertion can fail.
    if (args[0] === "get" && status === 0 && (err || code !== 0)) {
      const result = registration(JSON.parse(out));
      await run("stop", ":" + result.port, "--format", "json");
    }
    expect(status, err + out).toBe(code);
    expect(err).toBe("");
    const output: unknown = JSON.parse(out);
    return output;
  };
  const get = async (
    port: number,
    path: string,
    text: string,
  ): Promise<ReturnType<typeof registration>> =>
    registration(
      await invoke(
        0,
        "get",
        ":" + port + path,
        "--text",
        text,
        "--format",
        "json",
      ),
    );
  const stop = async (port: number) =>
    disposal(await invoke(0, "stop", ":" + port, "--format", "json"));
  return { session, spawn, run, cancel, invoke, get, stop };
}
