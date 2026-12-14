import { spawn } from "node:child_process";
import { connect } from "node:net";
import { Effect } from "effect";
import { SessionUnavailable, type SessionName } from "@stubd/core";

export const unavailable = () => new SessionUnavailable();
export const available = (path: string) =>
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
export const launch = (session: typeof SessionName.Type) =>
  Effect.callback<void, SessionUnavailable>((resume) => {
    const entry = process.argv[1]!;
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
