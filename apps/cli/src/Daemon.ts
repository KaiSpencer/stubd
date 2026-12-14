import { Effect, FileSystem, Option, Ref, Schedule, Schema } from "effect";
import {
  Disposal,
  Failure,
  SessionName,
  type Port,
  type Get,
} from "@stubd/core";
import { host, connect } from "@stubd/runtime/rpc";
import { Session } from "@stubd/runtime";
import { ipcClient, ipcServer, platform } from "#platform";
import { available, launch, unavailable } from "./Process";

const socket = Effect.fn("Daemon.socket")(function* (name: string) {
  const session = yield* Schema.decodeUnknownEffect(SessionName)(name).pipe(
    Effect.mapError(unavailable),
  );
  const fs = yield* FileSystem.FileSystem;
  const uid = process.getuid?.();
  if (uid === undefined) return yield* unavailable();
  const dir = "/tmp/stubd-" + uid;
  yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
  const st = yield* fs.lstat(dir);
  if (
    st.type !== "Directory" ||
    Option.getOrUndefined(st.uid) !== uid ||
    st.mode & 0o077
  )
    return yield* unavailable();
  return { session, path: dir + "/v1-" + session + ".sock" };
});

export const daemon = Effect.fn("Daemon.run")(
  function* (session: string) {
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
      yield* Effect.sleep(500);
      return (yield* Ref.get(active)) === 0 && (yield* empty);
    });
    yield* Effect.repeat(
      Effect.andThen(idle, (first) => (first ? idle : Effect.succeed(false))),
      { until: Boolean },
    );
  },
  Effect.scoped,
  Effect.provide(Session.layer),
  Effect.provide(platform),
);

// Probe only. Retrying a lost RPC response could allocate a second listener.
const ensure = Effect.fn("Daemon.ensure")(function* (
  session: typeof SessionName.Type,
  path: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const inode = fs.lstat(path).pipe(
    Effect.map((st) => (st.type === "Socket" ? st.ino : Option.none<bigint>())),
    Effect.catch((e) =>
      e.reason._tag === "NotFound"
        ? Effect.succeed(Option.none<bigint>())
        : Effect.fail(e),
    ),
  );
  const before = yield* inode;
  if (yield* available(path)) return;
  if (
    Option.isSome(before) &&
    Option.getOrUndefined(yield* inode) === before.value
  )
    yield* fs.remove(path, { force: true });
  yield* launch(session);
  yield* available(path).pipe(
    Effect.filterOrFail(Boolean, unavailable),
    Effect.retry(Schedule.spaced(20)),
    Effect.timeoutOrElse({ duration: 4000, orElse: unavailable }),
  );
});

const isFailure = Schema.is(Failure);
const rpcError = (e: unknown) => (isFailure(e) ? e : unavailable());
export const client = (name: string) => ({
  get: Effect.fn("Client.get")(
    function* (rule: Get) {
      const { session, path } = yield* socket(name);
      yield* ensure(session, path);
      return yield* Effect.flatMap(connect, (c) => c.get(rule)).pipe(
        Effect.provide(ipcClient(path)),
      );
    },
    Effect.scoped,
    Effect.mapError(rpcError),
  ),
  stop: Effect.fn("Client.stop")(
    function* (port: Port) {
      const { path } = yield* socket(name);
      if (!(yield* available(path)))
        return Disposal.make({ port, action: "absent" });
      return yield* Effect.flatMap(connect, (c) => c.stop({ port })).pipe(
        Effect.provide(ipcClient(path)),
      );
    },
    Effect.scoped,
    Effect.mapError(rpcError),
  ),
});
