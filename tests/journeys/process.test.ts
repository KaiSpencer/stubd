import { createServer as createHttpServer } from "node:http";
import { Schema } from "effect";
import { registration } from "../e2e/Protocol";
import { test, expect } from "bun:test";
import { connect, createServer } from "node:net";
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

for (const outcome of ["timeout", "dropped"] as const)
  for (const [tag, args] of [
    ["register", ["get", ":0/x", "--text", "ok"]],
    ["stop", ["stop", ":2222"]],
  ] as const)
    test(
      tag + " is sent once (" + outcome + " reply)",
      async () => {
        const cli = shell({
          STUBD_REQUEST_MS: outcome === "timeout" ? "500" : "5000",
        });
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const calls: string[] = [];
        const server = createHttpServer((request) => {
          const index = calls.push("") - 1;
          request.setEncoding("utf8");
          request.on("data", (chunk: string) => {
            calls[index] += chunk;
          });
          request.on("end", () => {
            if (outcome === "dropped") request.socket.destroy();
          });
        });
        server.listen(pathFor(cli.session));
        await once(server, "listening");
        try {
          const error = await cli.invoke(2, ...args, "--format=json");
          expect(calls).toHaveLength(1);
          expect(error).toMatchObject({
            code: outcome === "timeout" ? "REQUEST_TIMEOUT" : "OUTCOME_UNKNOWN",
          });
          const raw = Schema.decodeUnknownSync(
            Schema.Record(Schema.String, Schema.Unknown),
          )(JSON.parse(calls[0] ?? ""));
          expect(raw).toMatchObject({
            _tag: "Request",
            tag,
            payload:
              tag === "stop"
                ? { port: 2222 }
                : {
                    port: 0,
                    rule: {
                      match: { method: "GET", path: "/x" },
                      behavior: { response: { body: { text: "ok" } } },
                    },
                  },
          });
        } finally {
          server.close();
          server.closeAllConnections();
        }
      },
      18000,
    );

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
        const result = await cli.invoke(2, ...args, "--format", "json");
        expect(result).toMatchObject({
          _tag: "IncompatibleProtocol",
          code: "INCOMPATIBLE_PROTOCOL",
        });
      }
      expect(bytes).toBe(0);
      expect(existsSync(pathFor(cli.session))).toBeFalse();
    } finally {
      legacy.close();
    }
  });
