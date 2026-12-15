import { Context, Effect, Layer, Schema, Record } from "effect";
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai";
import { Diagnostic, diagnostic } from "@stubd/core";
import * as Operations from "./Operations";
import { DaemonClient } from "./DaemonClient";
import { version } from "../../../packages/stubd/package.json";

// Give the toolkit the external JSON Schema. Decode inside each handler so
// invalid arguments get the same redacted diagnostic as the CLI.
const input = (
  schema: Schema.Top,
  onExcessProperty: "error" | "ignore" = "error",
) => {
  const doc = Schema.toJsonSchemaDocument(schema, { onExcessProperty });
  return Object.keys(doc.definitions).length
    ? { ...doc.schema, $defs: doc.definitions }
    : doc.schema;
};
const operations = Operations.definitions;
type Name = keyof typeof operations;
const tool = <K extends Name>(name: K) => {
  const op = operations[name];
  return Tool.dynamic(name, {
    description: op.description,
    parameters: input(op.payload),
    success: op.success,
    failure: Diagnostic,
  })
    .annotate(Tool.Readonly, op.readOnly)
    .annotate(Tool.Destructive, !op.readOnly)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Idempotent, op.idempotent);
};
const names = Object.keys(operations) as Name[];
const toolkit = Toolkit.make(...names.map(tool));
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
  outputSchema: input(tool.successSchema, "ignore"),
}));
export const mcp = Effect.gen(function* () {
  const remote = yield* DaemonClient;
  const handler = (name: Name) => (args: unknown) =>
    Effect.gen(function* () {
      return yield* operations[name].run(args);
    }).pipe(
      Effect.provideService(DaemonClient, remote),
      Effect.mapError(diagnostic),
    );
  const handlers = toolkit.toLayer(
    Record.map(operations, (_, name) => handler(name)),
  );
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
