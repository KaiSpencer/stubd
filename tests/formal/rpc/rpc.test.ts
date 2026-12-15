import { test } from "bun:test";
import { Schema } from "effect";
import { closed } from "../../contracts/http";
import { ownDaemon } from "../../journeys/daemon";
import { failedCommand } from "../../journeys/failedCommand";
import { shell } from "../../journeys/shell";
import { trace } from "../spock";

const codes = {
  REQUEST_TIMEOUT: 1,
  OUTCOME_UNKNOWN: 2,
  INCOMPATIBLE_PROTOCOL: 3,
};
const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    code: Schema.Literals([
      "REQUEST_TIMEOUT",
      "OUTCOME_UNKNOWN",
      "INCOMPATIBLE_PROTOCOL",
    ]),
  }),
);

for (const outcome of ["timeout", "dropped", "incompatible"] as const) {
  test(`RPC dispatch count after ${outcome}`, async () => {
    const run = trace("rpc");
    run.observe("init", { calls: 0 });
    const { calls, error } = await failedCommand(outcome, [
      "get",
      ":0/x",
      "--text",
      "ok",
    ]);
    for (const [index] of calls.entries())
      run.observe("dispatch", { calls: index + 1 });
    run.observe(outcome, {
      calls: calls.length,
      code: codes[decode(error).code],
    });
    run.check();
  }, 18000);
}

test("daemon shutdown releases listeners without a caller stop", async () => {
  const cli = shell({ STUBD_IDLE_MS: "60000" });
  const run = trace("rpc");
  run.observe("init", { listening: false });
  let url: string;
  {
    await using _daemon = await ownDaemon(cli);
    const result = await cli.get(0, "/probe", "ok");
    url = result.url;
    run.observe("dispatch", { calls: 1 });
    run.observe("commit", {
      listening: (await (await fetch(url)).text()) === "ok",
    });
    run.observe("acknowledged", { committed: result.action === "created" });
  }
  await closed(url);
  run.observe("shutdown", { listening: false });
  run.check();
}, 18000);
