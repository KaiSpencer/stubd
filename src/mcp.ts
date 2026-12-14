import { Effect, Layer, Schema } from "effect";
import { McpServer, McpProtocol } from "effect/ai";
import { BunStdio } from "@effect/platform-bun";
import { control } from "./control";
import { error, operations, parse, type Op } from "./protocol";
import { version } from "../package.json";

const help: Record<Op, string> = {
  route:
    "Create or replace a loopback HTTP route. Sequence steps are HTTP status numbers or disconnect. Last repeats.",
  list: "List routes in this session.",
  requests:
    "List attempts since reset, including unmatched and failed requests.",
  inspect: "Inspect one attempt with opaque per-session header labels.",
  diff: "Compare attempts by ID, including headers and body equality.",
  assert:
    "Check an exact count and/or equality across attempts. Missing headers fail.",
  wait: "Wait for at least count requests since reset. Timeout in milliseconds.",
  reset: "Clear a listener's history and rewind its sequences.",
  stop: "Stop one listener, or all listeners in this session.",
};

export function mcp(session: string) {
  const tools = Object.entries(operations).map(([name, schema]) => ({
    name,
    description: help[name as Op],
    inputSchema: {
      ...Schema.toJsonSchemaDocument(schema).schema,
      type: "object" as const,
      additionalProperties: false,
    },
  }));
  const registrations = McpServer.toolSource({
    list: Effect.succeed(tools),
    owns: (name) => Object.hasOwn(operations, name),
    call: (name, args) =>
      Effect.gen(function* () {
        const cmd = yield* Effect.try({
          try: () => parse(name, args),
          catch: error,
        });
        return yield* control(session, cmd);
      }).pipe(
        Effect.catch((e) => Effect.succeed(e)),
        Effect.map((result) => ({
          isError: result.code !== 0,
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
        })),
      ),
  });
  return McpServer.layerStdio({
    name: "stubd",
    version,
    registrations,
    protocols: [
      McpProtocol.v2025_11_25,
      McpProtocol.v2025_06_18,
      McpProtocol.v2025_03_26,
    ],
  }).pipe(Layer.provide(BunStdio.layer), Layer.launch);
}
