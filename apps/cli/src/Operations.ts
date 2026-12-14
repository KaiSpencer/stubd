import { Effect } from "effect";
import {
  decodeGet,
  decodeStop,
  decodeStub,
  exactRule,
  operations,
} from "@stubd/core";
import { DaemonClient } from "./DaemonClient";

// Adapters handle syntax and presentation. These operations own decoding
// and dispatch for both CLI invocations and MCP tool calls.
export const stub = Effect.fn("Operations.stub")(function* (input: unknown) {
  const { method, port, path, ...response } = yield* decodeStub(input);
  const client = yield* DaemonClient;
  return yield* client.register({
    port,
    rule: exactRule(method, path, response),
  });
});
export const get = Effect.fn("Operations.get")(function* (input: unknown) {
  const command = yield* decodeGet(input);
  return yield* stub({ ...command, method: "GET" });
});
export const stop = Effect.fn("Operations.stop")(function* (input: unknown) {
  const command = yield* decodeStop(input);
  const client = yield* DaemonClient;
  return yield* client.stop(command);
});

export const definitions = {
  get: {
    ...operations.get,
    run: get,
    idempotent: false,
    description:
      "Set a static GET response. Port 0 allocates an unused loopback port.",
    example: ["get", ":0/hello", "--text", "hello", "--format", "json"],
  },
  stub: {
    ...operations.stub,
    run: stub,
    idempotent: false,
    description:
      "Set an exact method and path. Supply text or json, or status alone for no body. HEAD, 204, 205 and 304 require no body. Port 0 allocates a listener.",
    example: [
      "post",
      ":0/items",
      "--json",
      '{"id":1}',
      "--status",
      "201",
      "--format",
      "json",
    ],
  },
  stop: {
    ...operations.stop,
    run: stop,
    idempotent: true,
    description: "Stop a listener owned by this session. Safe to repeat.",
    example: ["stop", ":<port>", "--format", "json"],
  },
} as const;
export const examples = Object.fromEntries(
  Object.values(definitions).map(({ example }) => [example[0], example]),
);
