import { test, expect } from "bun:test";
import { createServer, type Socket } from "node:net";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { once } from "node:events";
import { shell } from "./shell";

const dir = "/tmp/stubd-" + process.getuid!();
const pathFor = (session: string) => dir + "/v1-" + session + ".sock";
test("SIGTERM runs daemon scope finalizers", async () => {
  const cli = shell();
  const path = pathFor(cli.session);
  const child = cli.spawn("_daemon", cli.session);
  try {
    for (let i = 0; i < 150 && !existsSync(path); i++) await Bun.sleep(20);
    expect(existsSync(path)).toBeTrue();
    child.kill("SIGTERM");
    await child.exited;
    expect(existsSync(path)).toBeFalse();
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await child.exited;
    if (existsSync(path)) unlinkSync(path);
  }
}, 10000);

test("a silent peer times out with unknown outcome and no replay", async () => {
  const cli = shell({ STUBD_REQUEST_MS: "200" });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sockets = new Set<Socket>();
  let calls = 0;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("data", () => calls++);
  });
  server.listen(pathFor(cli.session));
  await once(server, "listening");
  try {
    const result = await cli.invoke(
      2,
      "get",
      ":0/x",
      "--text",
      "ok",
      "--format",
      "json",
    );
    expect(result.code).toBe("REQUEST_TIMEOUT");
    expect(result.message).toContain("unknown");
    expect(calls).toBe(1);
  } finally {
    for (const socket of sockets) socket.destroy();
    server.close();
  }
}, 18000);
