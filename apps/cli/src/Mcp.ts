import { Effect, FileSystem, Layer, Schema } from "effect";
import { McpServer, McpProtocol } from "effect/ai";
import {
  diagnostic,
  type Failure,
  type Registration,
  type Disposal,
  operations,
  decodeGet,
  decodeStop,
} from "@stubd/core";
import { client } from "./Daemon";
import { version } from "../package.json";

const describe = (schema: Schema.Top) => ({
  ...Schema.toJsonSchemaDocument(schema).schema,
  type: "object" as const,
  additionalProperties: false,
});
export const tools = Object.entries(operations).map(([name, op]) => ({
  name,
  description: op.description,
  inputSchema: describe(op.payload),
  outputSchema: describe(op.success),
}));

export const mcp = Effect.fn("Mcp.run")(function* (session: string) {
  const fs = yield* FileSystem.FileSystem;
  const remote = client(session);
  const registrations = McpServer.toolSource({
    list: Effect.succeed(tools),
    owns: (name) => Object.hasOwn(operations, name),
    call: (name, args) => {
      const run: Effect.Effect<
        Registration | Disposal,
        Failure,
        FileSystem.FileSystem
      > =
        name === "get"
          ? decodeGet(args).pipe(Effect.flatMap(remote.get))
          : decodeStop(args).pipe(
              Effect.flatMap(({ port }) => remote.stop(port)),
            );
      return run.pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.match({
          onSuccess: (result) => ({
            content: [{ type: "text" as const, text: JSON.stringify(result) }],
            structuredContent: result,
          }),
          onFailure: (e) => ({
            isError: true,
            content: [
              { type: "text" as const, text: JSON.stringify(diagnostic(e)) },
            ],
          }),
        }),
      );
    },
  });
  return yield* McpServer.layerStdio({
    name: "stubd",
    version,
    registrations,
    protocols: [
      McpProtocol.v2025_11_25,
      McpProtocol.v2025_06_18,
      McpProtocol.v2025_03_26,
    ],
  }).pipe(Layer.launch);
});
