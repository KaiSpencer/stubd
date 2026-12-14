import { Context, Effect, FileSystem, Layer, Schema } from "effect";
import {
  Disposal,
  type Failure,
  StubdError,
  OutcomeUnknown,
  type TransportFailure,
  type Registration,
  type Register,
  type Stop,
} from "@stubd/core";
import { connect } from "@stubd/runtime/rpc";
import { available, prepare, socket, unavailable } from "@stubd/platform-posix";
import { ipcClient } from "#platform";
import { bounded, timing } from "./Timing";

// Only discovery can prove that we did not dispatch. Once the RPC starts,
// a broken connection gives no assurance about the server-side outcome.
const rejected = Schema.is(StubdError);
const rpcError = (error: unknown) =>
  rejected(error) ? error : new OutcomeUnknown();

export class DaemonClient extends Context.Service<
  DaemonClient,
  {
    readonly register: (
      input: Register,
    ) => Effect.Effect<Registration, Failure>;
    readonly stop: (input: Stop) => Effect.Effect<Disposal, TransportFailure>;
  }
>()("@stubd/cli/DaemonClient") {
  static readonly layer = (name: string) =>
    Layer.effect(
      DaemonClient,
      Effect.gen(function* () {
        const { requestMs } = yield* timing;
        const fs = yield* FileSystem.FileSystem;
        const register = Effect.fn("DaemonClient.register")(
          function* (rule: Register) {
            const { session, path } = yield* socket(name).pipe(
              Effect.mapError(unavailable),
            );
            yield* prepare(session, path).pipe(Effect.mapError(unavailable));
            return yield* Effect.flatMap(connect, (c) => c.register(rule)).pipe(
              Effect.provide(ipcClient(path)),
              Effect.scoped,
              Effect.mapError(rpcError),
              bounded(requestMs),
            );
          },
          Effect.provideService(FileSystem.FileSystem, fs),
        );
        const stop = Effect.fn("DaemonClient.stop")(
          function* (rule: Stop) {
            const { path } = yield* socket(name).pipe(
              Effect.mapError(unavailable),
            );
            if (!(yield* available(path)))
              return Disposal.make({ ...rule, action: "absent" });
            return yield* Effect.flatMap(connect, (c) => c.stop(rule)).pipe(
              Effect.provide(ipcClient(path)),
              Effect.scoped,
              Effect.mapError(() => new OutcomeUnknown()),
              bounded(requestMs),
            );
          },
          Effect.provideService(FileSystem.FileSystem, fs),
        );
        return DaemonClient.of({ register, stop });
      }),
    );
}
