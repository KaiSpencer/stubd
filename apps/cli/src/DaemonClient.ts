import { Context, Effect, FileSystem, Layer, Schema } from "effect";
import {
  Disposal,
  Listeners,
  ServerClosed,
  type inspections,
  type fixtureOperations,
  type Failure,
  StubdError,
  OutcomeUnknown,
  type TransportFailure,
  type Registration,
  type Register,
  type Stop,
} from "@stubd/core";
import { connect } from "@stubd/runtime/rpc";
import { discover, prepare, unavailable } from "@stubd/platform-posix";
import { ipcClient } from "#platform";
import { bounded, timing } from "./Timing";

// Only discovery can prove that we did not dispatch. Once the RPC starts,
// a broken connection gives no assurance about the server-side outcome.
const rejected = Schema.is(StubdError);
const rpcError = (error: unknown) =>
  rejected(error) ? error : new OutcomeUnknown();

type Specs = typeof inspections & typeof fixtureOperations;
type InspectionClient = {
  readonly [K in keyof Specs]: (
    input: Specs[K]["payload"]["Type"],
  ) => Effect.Effect<Specs[K]["success"]["Type"], Failure>;
};
export class DaemonClient extends Context.Service<
  DaemonClient,
  {
    readonly inspect: InspectionClient;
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
        const launch = <A, E>(
          call: (client: Effect.Success<typeof connect>) => Effect.Effect<A, E>,
        ) =>
          Effect.gen(function* () {
            const { session, path, running } = yield* discover(name);
            if (!running)
              yield* prepare(session, path).pipe(Effect.mapError(unavailable));
            return yield* Effect.flatMap(connect, call).pipe(
              Effect.provide(ipcClient(path)),
              Effect.scoped,
              Effect.mapError(rpcError),
              bounded(requestMs),
            );
          }).pipe(Effect.provideService(FileSystem.FileSystem, fs));
        const stop = Effect.fn("DaemonClient.stop")(
          function* (rule: Stop) {
            const { path, running } = yield* discover(name);
            if (!running) return Disposal.make({ ...rule, action: "absent" });
            return yield* Effect.flatMap(connect, (c) => c.stop(rule)).pipe(
              Effect.provide(ipcClient(path)),
              Effect.scoped,
              Effect.mapError(() => new OutcomeUnknown()),
              bounded(requestMs),
            );
          },
          Effect.provideService(FileSystem.FileSystem, fs),
        );
        const inspect = <A, E>(
          call: (client: Effect.Success<typeof connect>) => Effect.Effect<A, E>,
          extraMs = 0,
          absent?: A,
        ) =>
          Effect.gen(function* () {
            const { path, running } = yield* discover(name);
            if (!running) return absent ?? (yield* new ServerClosed());
            return yield* Effect.flatMap(connect, call).pipe(
              Effect.provide(ipcClient(path)),
              Effect.scoped,
              Effect.mapError(rpcError),
              bounded(requestMs + extraMs),
            );
          }).pipe(Effect.provideService(FileSystem.FileSystem, fs));
        return DaemonClient.of({
          register: (i) => launch((c) => c.register(i)),
          stop,
          inspect: {
            start: (i) => launch((c) => c.start(i)),
            apply: (i) => inspect((c) => c.apply(i)),
            remove: (i) => inspect((c) => c.remove(i)),
            reset: (i) => inspect((c) => c.reset(i)),
            export: (i) => inspect((c) => c.export(i)),
            list: () =>
              inspect((c) => c.list({}), 0, Listeners.make({ ports: [] })),
            check: (i) => inspect((c) => c.check(i)),
            rules: (i) => inspect((c) => c.rules(i)),
            requests: (i) => inspect((c) => c.requests(i)),
            verify: (i) => inspect((c) => c.verify(i)),
            waitFor: (i) => inspect((c) => c.waitFor(i), i.timeoutMs ?? 5000),
            clear: (i) => inspect((c) => c.clear(i)),
            capture: (i) => inspect((c) => c.capture(i)),
          },
        });
      }),
    );
}
