import { Context, Effect, FileSystem, Layer, Schema } from "effect";
import {
  Disposal,
  Failure,
  type Registration,
  type Get,
  type Stop,
} from "@stubd/core";
import { connect } from "@stubd/runtime/rpc";
import { available, prepare, socket, unavailable } from "@stubd/platform-posix";
import { ipcClient } from "#platform";
import { bounded, timing } from "./Timing";

const isFailure = Schema.is(Failure);
const rpcError = (error: unknown) => (isFailure(error) ? error : unavailable());

export class DaemonClient extends Context.Service<
  DaemonClient,
  {
    readonly get: (input: Get) => Effect.Effect<Registration, Failure>;
    readonly stop: (input: Stop) => Effect.Effect<Disposal, Failure>;
  }
>()("@stubd/cli/DaemonClient") {
  static readonly layer = (name: string) =>
    Layer.effect(
      DaemonClient,
      Effect.gen(function* () {
        const { requestMs } = yield* timing;
        const fs = yield* FileSystem.FileSystem;
        const get = Effect.fn("DaemonClient.get")(
          function* (rule: Get) {
            const { session, path } = yield* socket(name);
            yield* prepare(session, path);
            return yield* Effect.flatMap(connect, (c) => c.get(rule)).pipe(
              Effect.provide(ipcClient(path)),
              Effect.scoped,
              bounded(requestMs),
            );
          },
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.mapError(rpcError),
        );
        const stop = Effect.fn("DaemonClient.stop")(
          function* (rule: Stop) {
            const { path } = yield* socket(name);
            if (!(yield* available(path)))
              return Disposal.make({ ...rule, action: "absent" });
            return yield* Effect.flatMap(connect, (c) => c.stop(rule)).pipe(
              Effect.provide(ipcClient(path)),
              Effect.scoped,
              bounded(requestMs),
            );
          },
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.mapError(rpcError),
        );
        return DaemonClient.of({ get, stop });
      }),
    );
}
