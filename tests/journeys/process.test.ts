import { failure, registration } from "../e2e/Protocol";
import { test, expect } from "bun:test";
import { connect, createServer, type Socket } from "node:net";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { once } from "node:events";
import { ownDaemon } from "./daemon";
import { closed } from "../contracts/http";
import { shell, socketDir } from "./shell";

const dir = socketDir;
const pathFor = (session: string) => dir + "/v6-" + session + ".sock";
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
    const result = failure(
      await cli.invoke(2, "get", ":0/x", "--text", "ok", "--format", "json"),
    );
    expect(result.code).toBe("REQUEST_TIMEOUT");
    expect(result.message).toContain("unknown");
    expect(calls).toBe(1);
  } finally {
    for (const socket of sockets) socket.destroy();
    server.close();
  }
}, 18000);

test("a dropped reply cannot be classified as a failed connection or retried", async () => {
  const cli = shell();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let calls = 0;
  const server = createServer((socket) =>
    socket.once("data", () => {
      calls++;
      socket.destroy();
    }),
  );
  server.listen(pathFor(cli.session));
  await once(server, "listening");
  try {
    const result = failure(
      await cli.invoke(2, "get", ":0/x", "--text", "ok", "--format", "json"),
    );
    expect(calls).toBe(1);
    expect(result.code).toBe("OUTCOME_UNKNOWN");
  } finally {
    server.close();
  }
});

test("unfinished headers cannot hold a listener or block another port", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const a = await cli.get(0, "/x", "ok");
  const b = await cli.get(0, "/x", "ok");
  const socket = connect(a.port, "127.0.0.1");
  try {
    await once(socket, "connect");
    socket.on("error", () => {}); // Shutdown can reset a connection with incomplete input.
    socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n");
    const [stopped, updated] = await Promise.all([
      cli.stop(a.port),
      cli.get(b.port, "/x", "changed"),
    ]);
    expect(stopped.action).toBe("stopped");
    expect(updated.action).toBe("updated");
    expect(await (await fetch(updated.url)).text()).toBe("changed");
  } finally {
    socket.destroy();
    await Promise.all([cli.stop(a.port), cli.stop(b.port)]);
  }
}, 18000);

test("session cleanup releases a listener even if the caller lost the reply", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  let url: string;
  {
    await using _daemon = await ownDaemon(cli);
    const raw = await cli.run(
      "get",
      ":0/probe",
      "--text",
      "ok",
      "--format",
      "json",
    );
    url = registration(JSON.parse(raw.out)).url;
    expect(await (await fetch(url)).text()).toBe("ok");
    // Never pass a port to the finalizer.
  }
  await closed(url);
}, 15000);

for (const version of [1, 2, 3, 4, 5])
  test("v" + version + " sessions fail discovery before dispatch", async () => {
    const cli = shell();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    let bytes = 0;
    const legacy = createServer((socket) =>
      socket.on("data", (data) => {
        bytes += data.length;
      }),
    );
    legacy.listen(dir + "/v" + version + "-" + cli.session + ".sock");
    await once(legacy, "listening");
    try {
      for (const args of [
        ["get", ":0/x", "--text", "ok"],
        ["stop", ":2222"],
        ["clear", ":2222"],
      ]) {
        const result = failure(
          await cli.invoke(2, ...args, "--format", "json"),
        );
        expect(result.code).toBe("INCOMPATIBLE_PROTOCOL");
        expect(result.suggestion).toContain("--session");
      }
      expect(bytes).toBe(0);
      expect(existsSync(pathFor(cli.session))).toBeFalse();
    } finally {
      legacy.close();
    }
  });
