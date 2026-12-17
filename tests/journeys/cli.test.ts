import { description, disposal, registration, failure } from "../e2e/Protocol";
import { Schema } from "effect";
import { Diagnostic } from "../../packages/core/src";
import { test, expect } from "bun:test";
import { existsSync } from "node:fs";
import { ownDaemon } from "./daemon";
import { shell, socketDir } from "./shell";
import { closed } from "../contracts/http";

async function waitForIdleShutdown(session: string) {
  const path = socketDir + "/v7-" + session + ".sock";
  for (let i = 0; i < 60 && existsSync(path); i++) await Bun.sleep(40);
  expect(existsSync(path)).toBeFalse();
}

test("CLI idempotent cleanup and idle daemon shutdown", async () => {
  const cli = shell();
  let port = 0;
  try {
    port = (await cli.get(0, "/hello", "hello")).port;
  } finally {
    if (port) expect((await cli.stop(port)).action).toBe("stopped");
  }
  await closed("http://127.0.0.1:" + port);
  await waitForIdleShutdown(cli.session);
  expect((await cli.stop(port)).action).toBe("absent");
}, 20000);
test("a session cannot capture or stop another session's port", async () => {
  const a = shell(),
    b = shell();
  const first = await a.get(0, "/a", "owner");
  let second;
  try {
    // Keep B live across the rejected bind so stop must reach its daemon.
    second = await b.get(0, "/b", "neighbor");
    const collision = await b.invoke(
      2,
      "get",
      ":" + first.port + "/b",
      "--text",
      "stranger",
      "--format",
      "json",
    );
    expect(collision).toMatchObject({ code: "PORT_IN_USE" });
    expect((await b.stop(first.port)).action).toBe("absent");
    expect(await (await fetch(first.url)).text()).toBe("owner");
    expect(await (await fetch(second.url)).text()).toBe("neighbor");
  } finally {
    await Promise.all([a.stop(first.port), second && b.stop(second.port)]);
  }
}, 15000);
test("parallel first commands and independent listeners", async () => {
  const cli = shell();
  const attempts = await Promise.allSettled([
    cli.get(0, "/x", "one"),
    cli.get(0, "/x", "two"),
  ]);
  const results = attempts.flatMap((a) =>
    a.status === "fulfilled" ? [a.value] : [],
  );
  try {
    for (const a of attempts) if (a.status === "rejected") throw a.reason;
    expect(new Set(results.map((r) => r.port)).size).toBe(2);
    expect(
      await Promise.all(
        results.map((r) => fetch(r.url).then((res) => res.text())),
      ),
    ).toEqual(["one", "two"]);
  } finally {
    await Promise.all(results.map((r) => cli.stop(r.port)));
  }
}, 15000);
test("agent discovery lists the supported tools", async () => {
  const { invoke } = shell();
  expect(
    description(await invoke(0, "describe")).tools.map((t) => t.name),
  ).toEqual([
    "explain",
    "lint",
    "importOpenApi",
    "validate",
    "start",
    "apply",
    "export",
    "reset",
    "remove",
    "get",
    "stub",
    "stop",
    "list",
    "rules",
    "check",
    "requests",
    "verify",
    "waitFor",
    "clear",
    "capture",
  ]);
});

test("CLI returns a machine-readable invocation error for a missing response", async () => {
  const missing = failure(
    await shell().invoke(2, "get", ":0", "--format", "json"),
  );
  expect(missing.code).toBe("INVALID_COMMAND");
  expect(missing.message).toContain("--text");
});

for (const args of [
  ["get", ":70000", "--text", "x"],
  ["stop", ":0"],
])
  test(`CLI returns a machine-readable invocation error for ${args.join(" ")}`, async () => {
    const error = failure(await shell().invoke(2, ...args, "--format=json"));
    expect(error.code).toBe("INVALID_TARGET");
  });

test("a stale socket from a killed daemon is recoverable", async () => {
  const cli = shell();
  const p = cli.spawn("_daemon", cli.session);
  const path = socketDir + "/v7-" + cli.session + ".sock";
  try {
    for (let i = 0; i < 120 && !existsSync(path); i++) await Bun.sleep(20);
    expect(existsSync(path)).toBeTrue();
  } finally {
    p.kill("SIGKILL");
    await p.exited;
  }
  const result = await cli.get(0, "/", "recovered");
  try {
    expect(await (await fetch(result.url)).text()).toBe("recovered");
  } finally {
    await cli.stop(result.port);
  }
}, 15000);

test("an agent can use only describe examples to allocate, probe and clean up", async () => {
  const session = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(session);
  const { invoke, stop } = session;
  const { cli } = description(await invoke(0, "describe"));
  const post = registration(await invoke(0, ...cli.post));
  const reply = await fetch(post.url, { method: "POST", body: "incoming" });
  expect(reply.status).toBe(201);
  expect(await reply.json()).toEqual({ id: 1 });
  await stop(post.port);

  const result = registration(await invoke(0, ...cli.get));
  expect(await (await fetch(result.url)).text()).toBe("hello");
  const cleanup = cli.stop.map((token: string) =>
    token.replace("<port>", String(result.port)),
  );
  expect(disposal(await invoke(0, ...cleanup)).action).toBe("stopped");
  await closed(result.url);
}, 15000);

test("JSON failures preserve issue paths, reject ambiguous URLs and omit payloads", async () => {
  const cli = shell();
  const result = Schema.decodeUnknownSync(Diagnostic)(
    await cli.invoke(
      2,
      "get",
      ":0//hello",
      "--text",
      "sensitive payload",
      "--format",
      "json",
    ),
  );
  if (result._tag !== "InvalidTarget")
    throw new Error("Expected InvalidTarget");
  expect(result.issues[0]?.path).toEqual(["path"]);
  expect(JSON.stringify(result)).not.toContain("sensitive payload");
});

test("CLI rejects invalid request timeout configuration", async () => {
  const invalid = shell({ STUBD_REQUEST_MS: "-1" });
  expect(
    failure(await invalid.invoke(2, "stop", ":2222", "--format", "json")).code,
  ).toBe("INVALID_CONFIGURATION");
});

for (const flags of [
  ["--json", "{private"],
  ["--status", "private"],
  ["--text", "private", "--json", "null"],
  ["--status", "204", "--text", "private"],
  ["--header", "private", "--status", "200"],
  ["--header", "X: private", "--header", "x: duplicate", "--status", "200"],
]) {
  test(`response flags reject ${flags.join(" ")} without exposing the payload`, async () => {
    const result = await shell().invoke(
      2,
      "get",
      ":0",
      ...flags,
      "--format",
      "json",
    );
    expect(JSON.stringify(result)).not.toContain("private");
    expect(["INVALID_COMMAND", "INVALID_TARGET"]).toContain(
      failure(result).code,
    );
  });
}

for (const [code, ...flags] of [
  ["BODY_NOT_ALLOWED", "--json", "null", "--status", "204"],
  ["INVALID_STATUS", "--status", "private"],
  ["CONFLICTING_BODY_TYPES", "--text", "private", "--json", "0"],
  [
    "RESERVED_HEADER",
    "--header",
    "Content-Encoding: gzip",
    "--text",
    "private",
  ],
  ["INVALID_HEADER", "--header", "Content-Type:   ", "--text", "private"],
] as const) {
  test(`CLI redacts ${code} in JSON`, async () => {
    const result = await shell().invoke(
      2,
      "get",
      ":0",
      ...flags,
      "--format",
      "json",
    );
    expect(failure(result).code).toBe("INVALID_TARGET");
    const error = Schema.decodeUnknownSync(Diagnostic)(result);
    if (error._tag !== "InvalidTarget")
      throw new Error("Expected InvalidTarget");
    expect(error.issues[0]?.code).toBe(code);
    expect(error.issues[0]?.suggestion).toBeTruthy();
    expect(JSON.stringify(result)).not.toContain("private");
  });
}

test("CLI redacts BODY_NOT_ALLOWED in text", async () => {
  const text = await shell().run(
    "get",
    ":0",
    "--text",
    "private",
    "--status",
    "204",
  );
  expect(text.status).toBe(2);
  expect(text.err).toContain("BODY_NOT_ALLOWED");
  expect(text.err).toContain("Remove the body");
  expect(text.err).not.toContain("private");
});

for (const args of [
  ["verify", ":2222", "--times", "private"],
  ["requests", ":2222", "--matched", "private"],
  ["capture", ":2222", "private"],
] as const) {
  test("CLI redacts invalid arguments for " + args[0], async () => {
    const cli = shell();
    const error = await cli.invoke(2, ...args, "--format", "json");
    expect(error).toMatchObject({ code: "INVALID_TARGET" });
    expect(JSON.stringify(error)).not.toContain("private");
  });
}

test("CLI inspects listeners and rules before and after shutdown", async () => {
  const cli = shell();
  const run = (...args: string[]) => cli.invoke(0, ...args, "--format", "json");
  expect(await run("list")).toMatchObject({ ports: [] });
  const { url, port } = await cli.get(0, "/hello", "ok");
  const address = ":" + port;
  try {
    expect(await run("list")).toMatchObject({ ports: [port] });
    expect(await run("rules", address)).toMatchObject({
      rules: [{ method: "GET", path: "/hello", status: 200 }],
    });
    expect(await (await fetch(url)).text()).toBe("ok");
  } finally {
    await cli.stop(port);
  }
  await waitForIdleShutdown(cli.session);
  expect(
    await cli.invoke(2, "requests", address, "--format", "json"),
  ).toMatchObject({ code: "SERVER_CLOSED" });
}, 20000);

test("CLI captures an unmatched request and clears history without removing rules", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const run = (...args: string[]) => cli.invoke(0, ...args, "--format", "json");
  const { url, port } = await cli.get(0, "/hello", "ok");
  const address = ":" + port;
  await run("capture", address, "on");
  await fetch(url, { method: "POST", body: "test" });
  expect(
    await run("wait-for", address + "/hello", "--method", "POST"),
  ).toMatchObject({ request: { body: "test", matched: false } });
  await run("capture", address, "off");
  expect(await run("clear", address)).toMatchObject({ count: 1 });
  expect(await run("requests", address)).toMatchObject({
    requests: [],
    capturing: false,
  });
  expect(await (await fetch(url)).text()).toBe("ok");
}, 20000);

test("CLI verifies unmatched counts and times out waiting for a missing request", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const { url, port } = await cli.get(0, "/hello", "ok");
  const address = ":" + port;
  await fetch(url, { method: "POST", body: "test" });
  expect(
    await cli.invoke(
      0,
      "verify",
      address,
      "--matched",
      "false",
      "--times",
      "1",
      "--format=json",
    ),
  ).toMatchObject({ count: 1 });
  expect(
    await cli.invoke(2, "verify", address, "--times", "0", "--format", "json"),
  ).toMatchObject({ code: "VERIFICATION_FAILED", actual: 1 });
  expect(
    await cli.invoke(
      2,
      "wait-for",
      address + "/missing",
      "--timeout-ms",
      "10",
      "--format",
      "json",
    ),
  ).toMatchObject({ code: "WAIT_TIMEOUT" });
}, 20000);

test("CLI selects a payment rule, verifies it without capture and explains a miss", async () => {
  const cli = shell();
  const invoke = (...args: string[]) =>
    cli.invoke(0, ...args, "--format", "json");
  const rule = registration(
    await invoke(
      "post",
      ":0/orders/:id/pay",
      "--query",
      "mode=test",
      "--match-header",
      "X-Mode: demo",
      "--match-json",
      '{"card":"declined"}',
      "--status",
      "402",
      "--priority",
      "10",
    ),
  );
  const address = ":" + rule.port;
  try {
    const pay = (card: string) =>
      fetch(rule.url.replace(":id", "42") + "?mode=test", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Mode": "demo" },
        body: JSON.stringify({ card }),
      });
    expect((await pay("declined")).status).toBe(402);
    expect((await pay("sensitive")).status).toBe(404);
    expect(
      await invoke("verify", address, "--rule", rule.ruleId, "--times", "1"),
    ).toMatchObject({ count: 1 });
    const errors = await invoke(
      "requests",
      address,
      "--unmatched",
      "--explain",
    );
    expect(errors).toMatchObject({
      requests: [{ explanations: ["r1 JSON mismatch: $.card"] }],
    });
    expect(JSON.stringify(errors)).not.toContain("sensitive");
    await invoke("clear", address);
    await invoke("capture", address, "on", "--query", "--header", "X-Mode");
    await pay("declined");
    expect(
      await invoke(
        "verify",
        address,
        "--query",
        "mode=test",
        "--match-header",
        "x-mode: demo",
        "--match-json-exact",
        '{"card":"declined"}',
        "--times",
        "1",
      ),
    ).toMatchObject({ count: 1 });
  } finally {
    await cli.stop(rule.port);
  }
}, 20000);

test("ephemeral CLI listener expires after its registering process exits", async () => {
  // Keep list connected to the same daemon after its last listener expires.
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const route = registration(
    await cli.invoke(
      0,
      "get",
      ":0/temp",
      "--text",
      "ok",
      "--ttl-ms",
      "250",
      "--format",
      "json",
    ),
  );
  for (let i = 0; i < 30; i++) {
    const result = await cli.invoke(0, "list", "--format", "json");
    if (Schema.is(Schema.Struct({ ports: Schema.Tuple([]) }))(result)) {
      await closed(route.url);
      return;
    }
    await Bun.sleep(50);
  }
  throw new Error("listener remained active");
}, 20000);

test("CLI help goes to stdout", async () => {
  const { run } = shell();
  const help = await run("get", "--help");
  expect(help).toMatchObject({ status: 0, err: "" });
  expect(help.out).toContain("stubd get");
  expect(help.out).toContain("--match-json-exact");
  expect(help.out).toContain("--then");
});
test("CLI suppresses help in JSON mode", async () => {
  expect(await shell().run("get", "--help", "--format=json")).toEqual({
    status: 0,
    out: "",
    err: "",
  });
});
test("CLI validation goes to stderr", async () => {
  expect(await shell().run("get", ":0")).toEqual({
    status: 2,
    out: "",
    err: "Specify --text, --json or --status for an empty response. Run stubd --help\n",
  });
});

for (const [field, ...args] of [
  [
    "matched",
    "requests",
    ":2222",
    "--matched",
    "true",
    "--unmatched",
    "--query",
    "q=private",
  ],
  ["next", "get", ":0", "--status", "503", "--then", "{private"],
] as const) {
  test(`CLI reports invalid ${field} without values`, async () => {
    const result = await shell().invoke(2, ...args, "--format=json");
    expect(result).toMatchObject({
      code: "INVALID_TARGET",
      issues: [{ path: [field] }],
    });
    expect(JSON.stringify(result)).not.toContain("private");
  });
}

test("CLI text output identifies the listener across commands", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const { url, port } = await cli.get(0, "/hello", "hello");
  const address = ":" + port;
  expect(await cli.run("get", address + "/hello", "--text", "updated")).toEqual(
    {
      status: 0,
      out: "updated " + url + "\n",
      err: "",
    },
  );
  expect(await cli.run("list")).toEqual({
    status: 0,
    out: address + "\n",
    err: "",
  });
  expect(await cli.run("stop", address)).toEqual({
    status: 0,
    out: "stopped " + address + "\n",
    err: "",
  });
}, 15000);
