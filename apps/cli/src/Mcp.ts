import { Context, Effect, Layer, Schema } from "effect";
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai";
import { Diagnostic, diagnostic, operations } from "@stubd/core";
import * as Operations from "./Operations";
import { DaemonClient } from "./DaemonClient";
import { version } from "../package.json";

// Give the toolkit the external JSON Schema. Decode inside each handler so
// invalid arguments get the same redacted diagnostic as the CLI.
const input = (schema: Schema.Top) =>
  Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" }).schema;
const toolkit = Toolkit.make(
  Tool.dynamic("get", {
    description: operations.get.description,
    parameters: input(operations.get.payload),
    success: operations.get.success,
    failure: Diagnostic,
  }).annotate(Tool.OpenWorld, false),
  Tool.dynamic("stub", {
    description: operations.stub.description,
    parameters: input(operations.stub.payload),
    success: operations.stub.success,
    failure: Diagnostic,
  }).annotate(Tool.OpenWorld, false),
  Tool.dynamic("stop", {
    description: operations.stop.description,
    parameters: input(operations.stop.payload),
    success: operations.stop.success,
    failure: Diagnostic,
  })
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Idempotent, true),
);
export const tools = Object.values(toolkit.tools).map((tool) => ({
  annotations: {
    readOnlyHint: Context.get(tool.annotations, Tool.Readonly),
    destructiveHint: Context.get(tool.annotations, Tool.Destructive),
    idempotentHint: Context.get(tool.annotations, Tool.Idempotent),
    openWorldHint: Context.get(tool.annotations, Tool.OpenWorld),
  },
  name: tool.name,
  description: Tool.getDescription(tool),
  inputSchema: input(operations[tool.name].payload),
  outputSchema: Schema.toJsonSchemaDocument(tool.successSchema, {
    onExcessProperty: "ignore",
  }).schema,
}));
export const mcp = Effect.gen(function* () {
  const remote = yield* DaemonClient;
  const handlers = toolkit.toLayer({
    get: (args) =>
      Operations.get(args).pipe(
        Effect.provideService(DaemonClient, remote),
        Effect.mapError(diagnostic),
      ),
    stub: (args) =>
      Operations.stub(args).pipe(
        Effect.provideService(DaemonClient, remote),
        Effect.mapError(diagnostic),
      ),
    stop: (args) =>
      Operations.stop(args).pipe(
        Effect.provideService(DaemonClient, remote),
        Effect.mapError(diagnostic),
      ),
  });
  const registrations = McpServer.toolkit(toolkit).pipe(
    Layer.provide(handlers),
  );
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
