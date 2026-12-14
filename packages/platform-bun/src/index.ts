import { Effect, Layer, Schema } from "effect";
import { HttpServerError } from "effect/http";
import { Transport } from "@stubd/runtime";
import * as Server from "@effect/platform-bun/BunHttpServer";
import * as Client from "@effect/platform-bun/BunHttpClient";
export { layer as services } from "@effect/platform-bun/BunServices";
export { layer as stdio } from "@effect/platform-bun/BunStdio";

const systemError = Schema.is(Schema.Struct({ code: Schema.String }));
export const platform = Layer.succeed(Transport)({
  listen: (port) =>
    Server.make({
      port,
      hostname: "127.0.0.1",
      gracefulShutdownTimeout: 0,
    }).pipe(
      // Bun.serve can throw synchronously when the port is already occupied.
      Effect.catchDefect((cause) =>
        systemError(cause)
          ? Effect.fail(new HttpServerError.ServeError({ cause }))
          : Effect.die(cause),
      ),
    ),
});
export const ipcServer = (unix: string) =>
  Server.make({ unix, gracefulShutdownTimeout: 0 });
export const ipcClient = (unix: string) => Client.layerOptions({ unix });
