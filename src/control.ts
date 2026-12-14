import { Effect } from "effect";
import { lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { spawn } from "node:child_process";
import { Engine } from "./engine";
import { error, parse, type Command, type Result } from "./protocol";

function socket(session: string) {
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(session))
    throw Error("Invalid session name");
  const uid = process.getuid!();
  const dir = "/tmp/stubd-" + uid;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.uid !== uid || st.mode & 0o077)
    throw Error("Expected private directory " + dir);
  return dir + "/" + session + ".sock";
}

export function serveControl(
  session: string,
  engine: Engine,
  autoStop = false,
) {
  const unix = socket(session);
  let idleTimer: ReturnType<typeof setTimeout>;
  let active = 0;
  function idle() {
    clearTimeout(idleTimer);
    if (autoStop && !active && engine.idle)
      idleTimer = setTimeout(shutdown, 750);
  }
  const server = Bun.serve({
    unix,
    maxRequestBodySize: 2 * 1024 * 1024,
    async fetch(req, server) {
      server.timeout(req, 0);
      active++;
      try {
        const { op, args } = await req.json();
        const cmd = parse(op, args);
        const result = await Effect.runPromise(engine.execute(cmd), {
          signal: req.signal,
        });
        return Response.json(result);
      } catch (e) {
        return Response.json(error(e));
      } finally {
        active--;
        idle();
      }
    },
  });
  function shutdown() {
    engine.close();
    void server.stop(true);
    clearTimeout(idleTimer);
  }
  idle();
  return shutdown;
}
export function daemon(session: string) {
  const shutdown = serveControl(session, new Engine(), true);
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

async function send(
  session: string,
  cmd: Command,
  signal: AbortSignal,
): Promise<Result> {
  const unix = socket(session);
  const body = JSON.stringify(cmd);
  if (Buffer.byteLength(body) > 2 * 1024 * 1024)
    throw Error("Control request exceeds 2 MiB");
  for (let attempt = 0; attempt < 80; attempt++) {
    const existing = lstatSync(unix, { throwIfNoEntry: false });
    try {
      const res = await fetch("http://localhost/", {
        unix,
        method: "POST",
        body,
        signal,
        keepalive: false,
      });
      if (!res.ok) throw Error("Control error " + res.status);
      return (await res.json()) as Result;
    } catch (e) {
      // Retry only connection failures, never replay a possibly applied command.
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "ECONNREFUSED" && code !== "ENOENT") throw e;
      if (attempt === 0) {
        if (cmd.op === "stop") return { code: 0, message: "Stopped" };
        if (cmd.op === "list")
          return { code: 0, message: "No routes", data: [] };
        if (cmd.op !== "route")
          throw Error("Session has no listener. Configure a route first.");
        if (
          code === "ECONNREFUSED" &&
          existing?.isSocket() &&
          lstatSync(unix, { throwIfNoEntry: false })?.ino === existing.ino
        ) {
          try {
            unlinkSync(unix);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
          }
        }
        const args = Bun.main.startsWith("/$bunfs/") ? [] : [Bun.main];
        const child = spawn(process.execPath, [...args, "_daemon", session], {
          detached: true,
          stdio: "ignore",
          cwd: "/",
        });
        child.unref();
      }
      if (signal.aborted) throw signal.reason;
      await Bun.sleep(Math.min(5 + attempt * 3, 50));
    }
  }
  throw Error("Daemon failed to start");
}
export function control(session: string, cmd: Command) {
  return Effect.tryPromise({
    try: (signal) => send(session, cmd, signal),
    catch: error,
  }).pipe(Effect.catch((result) => Effect.succeed(result)));
}
