import { Schema } from "effect";
import { Diagnostic } from "../../packages/core/src";
import { expect, test } from "bun:test";
import { ownDaemon } from "./daemon";
import {
  registration,
  disposal,
  toolSuccess,
  toolFailure,
  listedTools,
} from "../e2e/Protocol";
import { mcp } from "./mcp";
import { closed } from "../contracts/http";
import { shell } from "./shell";

test("MCP discovery, real HTTP, structured failures and shared CLI ownership", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const { initialize, call, rpc, close } = mcp(cli);

  try {
    await initialize();
    expect(listedTools(await rpc("tools/list", {})).tools).toEqual(
      listedTools(await cli.invoke(0, "describe")).tools,
    );
    const bad = toolFailure(
      await call("get", { port: 0, path: "/../", text: "bad" }),
    );
    expect(JSON.parse(bad.content[0].text)).toMatchObject({
      _tag: "InvalidTarget",
      code: "INVALID_TARGET",
    });
    const malformed = toolFailure(
      await call("get", {
        port: 65536,
        path: "//hello",
        extra: "sensitive payload",
      }),
    );
    expect(malformed.content[0].text).not.toContain("sensitive payload");
    const error = Schema.decodeUnknownSync(Diagnostic)(
      JSON.parse(malformed.content[0].text),
    );
    if (error._tag !== "InvalidTarget")
      throw new Error("Expected InvalidTarget");
    const paths = error.issues.map((issue) => issue.path[0]);
    for (const key of ["port", "path", "text", "extra"])
      expect(paths).toContain(key);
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
