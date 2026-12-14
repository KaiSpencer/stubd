import { expect, test } from "bun:test";
import { ownDaemon } from "./daemon";
import { registration, disposal, toolSuccess } from "../e2e/Protocol";
import { mcp } from "./mcp";
import { closed } from "../contracts/http";
import { shell } from "./shell";

test("MCP discovery, real HTTP, structured failures and shared CLI ownership", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const { initialize, call, rpc, close } = mcp(cli);

  try {
    await initialize();
    expect((await rpc("tools/list", {})).tools).toEqual(
      (await cli.invoke(0, "describe")).tools,
    );
    const invalid = await call("stub", {
      method: "POST",
      port: 0,
      path: "/",
      status: 204,
      json: { secret: "private" },
    });
    expect(invalid.isError).toBeTrue();
    expect(JSON.parse(invalid.content[0].text).issues[0]).toMatchObject({
      code: "BODY_NOT_ALLOWED",
      path: ["json"],
    });
    const reserved = await call("stub", {
      port: 0,
      path: "/",
      method: "GET",
      text: "private",
      headers: { "Content-Encoding": "gzip" },
    });
    expect(JSON.parse(reserved.content[0].text).issues[0]).toMatchObject({
      code: "RESERVED_HEADER",
      path: ["headers"],
    });
    expect(invalid.content[0].text).not.toContain("private");
    const bad = await call("get", { port: 0, path: "/../", text: "bad" });
    expect(bad.isError).toBeTrue();
    expect(JSON.parse(bad.content[0].text)).toMatchObject({
      _tag: "InvalidTarget",
      code: "INVALID_TARGET",
    });
    const malformed = await call("get", {
      port: 65536,
      path: "//hello",
      extra: "sensitive payload",
    });
    expect(malformed.isError).toBeTrue();
    expect(malformed.content[0].text).not.toContain("sensitive payload");
    const issues = JSON.parse(malformed.content[0].text).issues;
    expect(issues.map((i: { path: string[] }) => i.path[0])).toEqual(
      expect.arrayContaining(["port", "path", "text", "extra"]),
    );
    const reply = await call("get", {
      port: 0,
      path: "/other",
      text: "second",
    });
    const { port, url } = registration(toolSuccess(reply));
    expect(await (await fetch(url)).text()).toBe("second");
    expect((await cli.get(port, "/other", "second")).action).toBe("unchanged");
    expect(disposal(toolSuccess(await call("stop", { port }))).action).toBe(
      "stopped",
    );
    await closed("http://127.0.0.1:" + port);
  } finally {
    await close();
  }
}, 20000);
