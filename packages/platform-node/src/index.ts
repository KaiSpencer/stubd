import { toIncomingMessage } from "@effect/platform-node/NodeHttpServerRequest";
import { createServer } from "node:http";
import { Effect, Layer } from "effect";
import { Transport } from "@stubd/runtime";
import * as Server from "@effect/platform-node/NodeHttpServer";
import * as Client from "@effect/platform-node/NodeHttpClient";
export { layer as services } from "@effect/platform-node/NodeServices";
export { runMain } from "@effect/platform-node/NodeRuntime";

// The Effect adapter closes the listening socket on shutdown. Node can
// still be waiting for a client to complete its headers at that point.
const listen = Effect.fnUntraced(function* (options: Server.Options) {
  const http = createServer();
  const server = yield* Server.make(() => http, {
    ...options,
    gracefulShutdownTimeout: 0,
  });
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => http.closeAllConnections()),
  );
  return server;
});
export const platform = Layer.succeed(Transport)({
  disconnect(request, mode) {
    const socket = toIncomingMessage(request).socket;
    if (mode === "reset" && typeof socket.resetAndDestroy === "function") {
      try {
        socket.resetAndDestroy();
        return;
      } catch {
        /* Some runtimes only support destroy. */
      }
    }
    socket.destroy();
  },
  listen: (port) => listen({ host: "127.0.0.1", port }),
});
export const ipcServer = (path: string) => listen({ path });
export const ipcClient = (socketPath: string) =>
  Client.layerNodeHttpOptions({ socketPath });
