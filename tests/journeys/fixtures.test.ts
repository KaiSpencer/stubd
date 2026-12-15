import { expect, test } from "bun:test";
import { Schema } from "effect";
import { closed } from "../contracts/http";
import { disposal, registration } from "../e2e/Protocol";
import { ownDaemon } from "./daemon";
import expected from "./fixtures/cli.json";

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
  expect({
    created: {
      ...created,
      port: "<port>",
      url: url.replace(address, ":<port>"),
    },
    list: { ...list, ports: ["<port>"] },
    rules,
    stopped,
    absent: await stop(),
  }).toStrictEqual(expected);
}, 15000);
