import { Effect } from "effect";
import { decodeGet, decodeStop, decodeStub, exactRule } from "@stubd/core";
import { DaemonClient } from "./DaemonClient";

// Adapters handle syntax and presentation. These operations own decoding
// and dispatch for both CLI invocations and MCP tool calls.
export const get = Effect.fn("Operations.get")(function* (input: unknown) {
  const command = yield* decodeGet(input);
  const client = yield* DaemonClient;
  return yield* client.register({
    port: command.port,
    rule: exactRule("GET", command.path, { text: command.text }),
  });
});
export const stub = Effect.fn("Operations.stub")(function* (input: unknown) {
  const { method, port, path, ...response } = yield* decodeStub(input);
  const client = yield* DaemonClient;
  return yield* client.register({
    port,
    rule: exactRule(method, path, response),
  });
});
export const stop = Effect.fn("Operations.stop")(function* (input: unknown) {
  const command = yield* decodeStop(input);
  const client = yield* DaemonClient;
  return yield* client.stop(command);
});
