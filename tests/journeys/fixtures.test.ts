import { expect, test } from "bun:test";
import { Schema } from "effect";
import { closed } from "../contracts/http";
import { disposal, registration, toolFailure } from "../e2e/Protocol";
import { ownDaemon } from "./daemon";
import { fixture } from "./fixture";
import { mcp } from "./mcp";
import { shell } from "./shell";

// Compare original fields, including any extras a result decoder would strip.
const fields = Schema.decodeUnknownSync(
  Schema.Record(Schema.String, Schema.Unknown),
);

test("CLI JSON from registration through idempotent stop", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  await using _daemon = await ownDaemon(cli);
  const invoke = (...args: string[]) => cli.invoke(0, ...args, "--format=json");
  const created = fields(await invoke("get", ":0/probe", "--text", "ok"));
  const { port, url } = registration(created);
  const address = ":" + port;
  expect(String(url)).toBe("http://127.0.0.1" + address + "/probe");
  expect(await (await fetch(url)).text()).toBe("ok");
  const list = fields(await invoke("list"));
  expect(list["ports"]).toStrictEqual([port]);
  const rules = await invoke("rules", address);
  const stop = async () => {
    const raw = fields(await invoke("stop", address));
    expect(disposal(raw).port).toBe(port);
    return { ...raw, port: "<port>" };
  };
  const stopped = await stop();
  await closed(url);
  await fixture("cli", {
    created: {
      ...created,
      port: "<port>",
      url: url.replace(address, ":<port>"),
    },
    list: { ...list, ports: ["<port>"] },
    rules,
    stopped,
    absent: await stop(),
  });
}, 15000);

test("CLI and MCP structured diagnostics and discovery", async () => {
  const cli = shell();
  const client = mcp(cli);
  try {
    await client.initialize();
    const tools = fields(await client.rpc("tools/list", {}));
    const describe = fields(await cli.invoke(0, "describe"));
    expect(describe["tools"]).toStrictEqual(tools["tools"]);
    await fixture("mcp-tools", tools);
    const invalid = fields(
      await client.call("stub", {
        method: "POST",
        port: 0,
        path: "/",
        status: 204,
        json: { secret: "private" },
      }),
    );
    const [content] = toolFailure(invalid).content;
    const [original] = Schema.decodeUnknownSync(
      Schema.Tuple([Schema.Record(Schema.String, Schema.Unknown)]),
    )(invalid["content"]);
    const target = await cli.invoke(
      2,
      "get",
      ":0//hello",
      "--text",
      "private",
      "--format=json",
    );
    expect(JSON.stringify([invalid, target])).not.toContain("private");
    await fixture("diagnostics", {
      command: await cli.invoke(2, "get", ":0", "--format=json"),
      target,
      mcp: {
        ...invalid,
        content: [{ ...original, text: fields(JSON.parse(content.text)) }],
      },
    });
  } finally {
    await client.close();
  }
}, 15000);
