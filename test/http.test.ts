import { test, expect } from "bun:test";
import { client, freePort } from "./helpers";
import { existsSync } from "node:fs";
import { connect } from "node:net";

test("payment retry, redacted inspection, fail then pass, reset and last-step repeat", async () => {
  const { json } = client(),
    port = freePort(),
    addr = `:${port}/payments`;
  const send = async (key: string, body = "secret-body") => {
    const r = await fetch("http://127.0.0.1" + addr + "?token=secret-query", {
      method: "POST",
      headers: { "Idempotency-Key": key, Authorization: "secret-bearer" },
      body,
    });
    await r.text();
    return r.status;
  };
  try {
    await json(0, "post", addr, "--sequence", "503,503,200");
    expect([
      await send("secret-a"),
      await send("secret-a"),
      await send("secret-b"),
    ]).toEqual([503, 503, 200]);
    await json(0, "wait", "post", addr, "--count", "3");
    const rows = await json(0, "requests", ":" + port);
    expect(rows.data.attempts.map((x: any) => x.intended)).toEqual([
      503, 503, 200,
    ]);
    const check = [
      "assert",
      "post",
      addr,
      "--count",
      "3",
      "--same-header",
      "Idempotency-Key",
      "--same-body",
    ];
    await json(0, "assert", "post", addr, "--count", "3");
    const mismatch = await json(1, ...check);
    expect(mismatch.data.mismatch).toBe(3);
    const diff = await json(0, "diff", "1", "3");
    expect(diff.data.changes.map((x: any) => x.header)).toEqual([
      "idempotency-key",
    ]);
    const details = await json(0, "inspect", "1");
    expect(JSON.stringify({ rows, diff, mismatch, details })).not.toContain(
      "secret-",
    );
    await json(1, "assert", "post", addr, "--same-header", "missing");
    await json(0, "reset", ":" + port);
    await json(2, "inspect", "1");
    expect([await send("a"), await send("a"), await send("a")]).toEqual([
      503, 503, 200,
    ]);
    await json(0, ...check);
    expect(await send("a", "different")).toBe(200);
    expect(
      (await json(1, "assert", "post", addr, "--same-body")).data.mismatch,
    ).toBe(7);
    await json(1, ...check);
  } finally {
    await json(0, "stop");
  }
}, 15000);

test("simultaneous startup, replacement, session isolation, contested port and idle shutdown", async () => {
  const a = client(),
    b = client(),
    port = freePort(),
    addr = ":" + port,
    url = "http://127.0.0.1" + addr;
  const read = async (path: string) =>
    (await fetch(url + path, { keepalive: false })).text();
  try {
    await Promise.all([
      a.json(0, "get", addr + "/a", "--text", "v1"),
      a.json(0, "get", addr + "/b", "--text", "b"),
    ]);
    expect(await read("/a")).toBe("v1");
    await b.json(2, "get", addr + "/a", "--text", "wrong");
    expect(await read("/b")).toBe("b");
    await a.json(0, "get", addr + "/a", "--json", "[42]");
    expect(await read("/a")).toBe("[42]");
    expect((await a.json(0, "requests")).data.attempts).toHaveLength(3);
    await b.json(0, "get", ":" + freePort() + "/a");
    expect((await b.json(0, "requests")).data.attempts).toHaveLength(0);
    await a.json(0, "stop", addr);
    await expect(read("/a")).rejects.toThrow();
    const path = "/tmp/stubd-" + process.getuid!() + "/" + a.session + ".sock";
    for (let i = 0; i < 40 && existsSync(path); i++) await Bun.sleep(50);
    expect(existsSync(path)).toBeFalse();
  } finally {
    await Promise.all([a.run("stop"), b.run("stop")]);
  }
}, 12000);

test("unmatched, disconnected, timed out and changed routes stay observable", async () => {
  const { json } = client(),
    port = freePort(),
    addr = ":" + port + "/a",
    url = "http://127.0.0.1" + addr;
  try {
    await json(0, "post", addr, "--sequence", "disconnect,201");
    await json(1, "wait", "post", addr, "--timeout", "30ms");
    expect((await fetch(url)).status).toBe(404);
    await expect(
      fetch(url, { method: "POST", body: "hi", keepalive: false }),
    ).rejects.toThrow();
    expect((await fetch(url, { method: "POST" })).status).toBe(201);
    await json(0, "assert", "post", addr, "--count", "2");
    const rows = (await json(0, "requests")).data.attempts;
    expect(rows[0].intended).toBe("unmatched");
    expect(rows[1].outcome).toBe("disconnected");
  } finally {
    await json(0, "stop");
  }
}, 10000);

test("a partial upload reserves the first slot and cancellation cannot prove body equality", async () => {
  const { json } = client(),
    port = freePort(),
    addr = ":" + port + "/slow";
  let socket;
  try {
    await json(0, "post", addr, "--sequence", "503,202");
    const waiting = json(0, "wait", "post", addr, "--timeout", "3s");
    socket = connect(port, "127.0.0.1");
    socket.write(
      "POST /slow HTTP/1.1\r\nHost: localhost\r\nContent-Length: 50\r\n\r\npartial",
    );
    await waiting;
    const r = await fetch("http://127.0.0.1" + addr, {
      method: "POST",
      body: "second",
    });
    expect(r.status).toBe(202);
    socket.destroy();
    await json(2, "assert", "post", addr, "--same-body");
    const row = (await json(0, "inspect", "1")).data;
    expect(row.complete).toBeFalse();
    expect(row.outcome).toBe("cancelled");
  } finally {
    socket?.destroy();
    await json(0, "stop");
  }
}, 10000);

test("delay, file responses, root matching and route replacement while in flight", async () => {
  const { json } = client(),
    port = freePort(),
    addr = ":" + port,
    url = "http://127.0.0.1" + addr;
  try {
    await json(
      0,
      "get",
      addr,
      "--delay",
      "550ms",
      "--file",
      import.meta.dir + "/../LICENSE",
    );
    const original = fetch(url, { keepalive: false });
    await json(0, "wait", "get", addr);
    await json(0, "get", addr, "--text", "replacement");
    expect(await (await fetch(url, { keepalive: false })).text()).toBe(
      "replacement",
    );
    expect(
      (await (await original).text()).startsWith("MIT License"),
    ).toBeTrue();
    expect((await json(0, "list")).data[0].attempts).toBe(1);
    expect((await json(0, "requests", addr + "/")).data.attempts).toHaveLength(
      2,
    );
  } finally {
    await json(0, "stop");
  }
});

test("recovers the session after a killed daemon leaves a stale socket", async () => {
  const { spawn, session, json } = client(),
    port = freePort(),
    addr = ":" + port;
  const path = "/tmp/stubd-" + process.getuid!() + "/" + session + ".sock";
  const orphan = spawn("_daemon", session);
  try {
    for (let i = 0; i < 100 && !existsSync(path); i++) await Bun.sleep(10);
    expect(existsSync(path)).toBeTrue();
    orphan.kill("SIGKILL");
    await orphan.exited;
    await json(0, "get", addr, "--text", "fresh");
    expect(await (await fetch("http://127.0.0.1" + addr)).text()).toBe("fresh");
  } finally {
    if (orphan.exitCode === null && !orphan.signalCode) orphan.kill();
    await json(0, "stop");
  }
});

test("bounded traffic stays ordered under load and reset restores checks", async () => {
  const { json } = client(),
    addr = ":" + freePort(),
    url = "http://127.0.0.1" + addr + "/burst";
  try {
    await json(0, "post", addr + "/burst", "--sequence", "503,503,200");
    const send = async () => {
      const r = await fetch(url, { method: "POST", body: "data" });
      await r.text();
      return r.status;
    };
    for (let i = 0; i < 32; i++) {
      const batch = await Promise.all(Array.from({ length: 32 }, send));
      expect(batch.filter((s) => s === 503).length).toBe(i === 0 ? 2 : 0);
    }
    const { data } = await json(0, "requests", addr);
    expect(data.truncated).toBeTrue();
    expect(data.attempts).toHaveLength(1000);
    expect(data.attempts[0].id).toBe(25);
    expect(data.attempts.at(-1).id).toBe(1024);
    await json(2, "assert", "post", addr + "/burst", "--count", "1000");
    await json(0, "reset", addr);
    expect(await send()).toBe(503);
    await json(0, "assert", "post", addr + "/burst", "--count", "1");
  } finally {
    await json(0, "stop");
  }
}, 15000);

test("closing a client during the response delay records a cancelled attempt", async () => {
  const { json } = client(),
    port = freePort(),
    addr = ":" + port + "/delay";
  try {
    await json(0, "get", addr, "--delay", "5s");
    const socket = connect(port, "127.0.0.1");
    socket.write("GET /delay HTTP/1.1\r\nHost: localhost\r\n\r\n");
    try {
      await json(0, "wait", "get", addr, "--timeout", "2s");
    } finally {
      socket.destroy();
    }
    let row;
    for (let i = 0; i < 10; i++) {
      row = (await json(0, "inspect", "1")).data;
      if (row.outcome !== "pending") break;
      await Bun.sleep(10);
    }
    expect(row.outcome).toBe("cancelled");
    expect(row.intended).toBe(200);
  } finally {
    await json(0, "stop");
  }
}, 10000);
