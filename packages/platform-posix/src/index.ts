import { spawn } from "node:child_process";
import { connect } from "node:net";
import { Effect, FileSystem, Option, Schedule, Schema } from "effect";
import {
  IncompatibleProtocol,
  SessionUnavailable,
  SessionName,
  SocketPath,
} from "@stubd/core";

export const unavailable = () => new SessionUnavailable();
export const available = (path: SocketPath) =>
  Effect.callback<boolean, SessionUnavailable>((resume) => {
    const s = connect(path);
    s.once("connect", () => {
      s.destroy();
      resume(Effect.succeed(true));
    });
    s.once("error", (e: NodeJS.ErrnoException) =>
      resume(
        e.code === "ENOENT" || e.code === "ECONNREFUSED"
          ? Effect.succeed(false)
          : Effect.fail(unavailable()),
      ),
    );
    return Effect.sync(() => {
      s.destroy();
    });
  }).pipe(Effect.timeoutOrElse({ duration: 1500, orElse: unavailable }));

// The daemon outlives this CLI process. Compiled Bun binaries embed their entry.
const launch = (session: SessionName) =>
  Effect.callback<void, SessionUnavailable>((resume) => {
    const entry = process.argv[1];
    if (!entry) return resume(unavailable());
    const args = entry.startsWith("/$bunfs/") ? [] : [entry];
    const child = spawn(process.execPath, [...args, "_daemon", session], {
      cwd: "/",
      detached: true,
      stdio: "ignore",
    });
    child.once("error", () => resume(unavailable()));
    child.once("spawn", () => {
      child.unref();
      resume(Effect.void);
    });
  });

// Bump this when the registration contract changes. Never send a mutation
// to an incompatible daemon, even to discover whether it understands it.
const protocolVersion = 7;
export const socket = Effect.fn("Daemon.socket")(function* (name: string) {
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
  const versioned = (version: number) =>
    SocketPath.make(dir + "/v" + version + "-" + session + ".sock");
  return {
    session,
    path: versioned(protocolVersion),
    legacy: [
      versioned(6),
      versioned(5),
      versioned(4),
      versioned(3),
      versioned(2),
      versioned(1),
    ],
  };
});

export const discover = Effect.fn("Daemon.discover")(function* (name: string) {
  const { session, path, legacy } = yield* socket(name).pipe(
    Effect.mapError(unavailable),
  );
  const running = yield* available(path);
  if (!running)
    for (const previous of legacy)
      if (yield* available(previous)) return yield* new IncompatibleProtocol();
  return { session, path, running };
});

export const prepare = Effect.fn("Process.prepare")(function* (
  session: SessionName,
  path: SocketPath,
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
  // Probe only. Sending a port-zero operation twice allocates two listeners.
  yield* available(path).pipe(
    Effect.filterOrFail(Boolean, unavailable),
    Effect.retry(Schedule.spaced(20)),
    Effect.timeoutOrElse({ duration: 4000, orElse: unavailable }),
  );
});
