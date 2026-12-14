import { Effect, Layer, Ref } from "effect";
import { host } from "@stubd/runtime/rpc";
import { Session } from "@stubd/runtime";
import { ipcServer, platform } from "#platform";
import { socket } from "@stubd/platform-posix";
import { timing } from "./Timing";
export const daemon = Effect.fn("Daemon.run")(
  function* (session: string) {
    const { idleMs } = yield* timing;
    const { path } = yield* socket(session);
    const server = yield* ipcServer(path);
    const { handle, empty } = yield* host;
    const active = yield* Ref.make(0);
    yield* server.serve(
      Effect.acquireUseRelease(
        Ref.update(active, (n) => n + 1),
        () => handle,
        () => Ref.update(active, (n) => n - 1),
      ),
    );
    // Allow the final RPC response to flush before ending an empty session.
    const idle = Effect.gen(function* () {
      yield* Effect.sleep(idleMs);
      return (yield* Ref.get(active)) === 0 && (yield* empty);
    });
    yield* Effect.repeat(
      Effect.andThen(idle, (first) => (first ? idle : Effect.succeed(false))),
      { until: Boolean },
    );
  },
  Effect.scoped,
  Effect.provide(Session.layer.pipe(Layer.provideMerge(platform))),
);
