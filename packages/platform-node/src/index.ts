import { createServer } from "node:http";
import { Layer } from "effect";
import { Transport } from "@stubd/runtime";
import * as Server from "@effect/platform-node/NodeHttpServer";
import * as Client from "@effect/platform-node/NodeHttpClient";
export { layer as services } from "@effect/platform-node/NodeServices";
export { layer as stdio } from "@effect/platform-node/NodeStdio";

export const platform = Layer.succeed(Transport)({
  listen: (port) =>
    Server.make(() => createServer(), { host: "127.0.0.1", port }),
});
export const ipcServer = (path: string) =>
  Server.make(() => createServer(), { path });
export const ipcClient = (socketPath: string) =>
  Client.layerNodeHttpOptions({ socketPath });
