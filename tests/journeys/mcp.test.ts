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

const invalidTarget = (text: string) => {
  const error = Schema.decodeUnknownSync(Diagnostic)(JSON.parse(text));
  if (error._tag !== "InvalidTarget") throw new Error("Expected InvalidTarget");
  return error;
};
test("MCP discovery, real HTTP, structured failures and shared CLI ownership", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const { initialize, call, rpc, close } = mcp(cli);

  try {
    await initialize();
    const tools = listedTools(await rpc("tools/list", {})).tools;
    expect(tools).toStrictEqual(
      listedTools(await cli.invoke(0, "describe")).tools,
    );
    const required: Record<string, string[]> = {
      check: ["port"],
      explain: ["port"],
      lint: ["version", "routes"],
      importOpenApi: ["openapi", "paths"],
      validate: ["version", "routes"],
      start: ["port", "fixture"],
      apply: ["port", "fixture"],
      export: ["port"],
      remove: ["port"],
      reset: ["port"],
      get: ["port", "path", "text"],
      stub: ["port", "path", "method"],
      stop: ["port"],
      list: [],
      rules: ["port"],
      requests: ["port"],
      verify: ["port", "times"],
      waitFor: ["port"],
      clear: ["port"],
      capture: ["port", "enabled"],
    };
    const decodeTool = Schema.decodeUnknownSync(
      Schema.Struct({
        name: Schema.String,
        inputSchema: Schema.Struct({
          required: Schema.optional(Schema.Array(Schema.String)),
        }),
        annotations: Schema.Unknown,
      }),
    );
    for (const tool of tools) {
      const { name, inputSchema, annotations } = decodeTool(tool);
      const keys = required[name];
      if (!keys) throw new Error("Unexpected tool " + name);
      expect([...(inputSchema.required ?? [])].sort()).toEqual(keys.toSorted());
      const readOnly = [
        "check",
        "explain",
        "lint",
        "importOpenApi",
        "validate",
        "export",
        "list",
        "rules",
        "requests",
        "verify",
        "waitFor",
      ].includes(name);
      expect(annotations).toMatchObject({
        readOnlyHint: readOnly,
        destructiveHint: !readOnly,
        idempotentHint: !["get", "stub", "start", "remove"].includes(name),
        openWorldHint: false,
      });
    }
    const bad = toolFailure(
      await call("get", { port: 0, path: "/../", text: "bad" }),
    );
    const invalid = toolFailure(
      await call("stub", {
        method: "POST",
        port: 0,
        path: "/",
        status: 204,
        json: { secret: "private" },
      }),
    );
    expect(invalid.isError).toBeTrue();
    expect(invalidTarget(invalid.content[0].text).issues[0]).toMatchObject({
      code: "BODY_NOT_ALLOWED",
      path: ["json"],
    });
    const reserved = toolFailure(
      await call("stub", {
        port: 0,
        path: "/",
        method: "GET",
        text: "private",
        headers: { "Content-Encoding": "gzip" },
      }),
    );
    expect(invalidTarget(reserved.content[0].text).issues[0]).toMatchObject({
      code: "RESERVED_HEADER",
      path: ["headers"],
    });
    expect(invalid.content[0].text).not.toContain("private");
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
    const error = invalidTarget(malformed.content[0].text);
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
    expect(toolSuccess(await call("list", {}))).toEqual({
      _tag: "Listeners",
      ports: [port],
    });
    expect(toolSuccess(await call("rules", { port }))).toMatchObject({
      rules: [{ method: "GET", path: "/other", status: 200 }],
    });
    expect(
      toolSuccess(await call("verify", { port, path: "/other", times: 1 })),
    ).toMatchObject({ count: 1 });
    expect(
      toolSuccess(await call("waitFor", { port, method: "GET" })),
    ).toMatchObject({ request: { matched: true } });
    const mismatch = toolFailure(await call("verify", { port, times: 0 }));
    expect(JSON.parse(mismatch.content[0].text)).toMatchObject({
      code: "VERIFICATION_FAILED",
      actual: 1,
    });
    toolSuccess(await call("capture", { port, enabled: true }));
    await fetch(url, { method: "POST", body: "sample" });
    expect(
      await cli.invoke(
        0,
        "requests",
        ":" + port + "/other",
        "--matched",
        "false",
        "--format",
        "json",
      ),
    ).toMatchObject({ requests: [{ body: "sample", matched: false }] });
    expect(toolSuccess(await call("clear", { port }))).toMatchObject({
      count: 2,
    });
    const special = registration(
      toolSuccess(
        await call("stub", {
          port,
          method: "POST",
          path: "/orders/:id",
          match: {
            query: { mode: "test" },
            headers: { "X-Test": "yes" },
            json: { card: "declined" },
            priority: 1,
          },
          status: 402,
        }),
      ),
    );
    const payment = await fetch(
      special.url.replace(":id", "42") + "?mode=test",
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-test": "yes" },
        body: '{"card":"declined"}',
      },
    );
    expect(payment.status).toBe(402);
    expect(
      toolSuccess(
        await call("verify", { port, ruleId: special.ruleId, times: 1 }),
      ),
    ).toMatchObject({ count: 1 });
    expect(disposal(toolSuccess(await call("stop", { port }))).action).toBe(
      "stopped",
    );
    await closed("http://127.0.0.1:" + port);
  } finally {
    await close();
  }
}, 20000);
