import { Effect, Schema } from "effect";
import { spawn } from "node:child_process";
import { constants } from "node:os";
import { Engine } from "./engine";
import { serveControl } from "./control";
import { disposable, sequenceOf } from "./protocol";

export function runChild(
  method: string,
  spec: string,
  env: string,
  command: string[],
) {
  if (
    env === "STUBD_SESSION" ||
    !command.length ||
    !spec.includes("=") ||
    !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(env)
  )
    throw Error("Expected run --post /path=503,200 --env BASE_URL -- command");
  const [path, steps] = spec.split(/=(.*)/);
  const sequence = sequenceOf(steps);
  const rule = Schema.decodeUnknownSync(disposable)({ method, path, sequence });
  return Effect.scoped(
    Effect.gen(function* () {
      const engine = new Engine();
      const session = crypto.randomUUID();
      const port = yield* Effect.acquireRelease(
        Effect.tryPromise(() => engine.temporary(rule)),
        () => Effect.sync(() => engine.close()),
      );
      yield* Effect.acquireRelease(
        Effect.try(() => serveControl(session, engine)),
        (stop) => Effect.sync(stop),
      );
      let cleanup = () => {};
      return yield* Effect.callback<number, Error>((resume) => {
        const child = spawn(command[0], command.slice(1), {
          stdio: "inherit",
          detached: true,
          env: {
            ...process.env,
            STUBD_SESSION: session,
            [env]: "http://127.0.0.1:" + port,
          },
        });
        let killTimer: ReturnType<typeof setTimeout> | undefined;
        function forward(signal: NodeJS.Signals) {
          if (!child.pid) return;
          try {
            process.kill(-child.pid, signal);
          } catch {}
          if (signal !== "SIGKILL")
            killTimer = setTimeout(() => forward("SIGKILL"), 1500);
        }
        const term = () => forward("SIGTERM"),
          interrupt = () => forward("SIGINT");
        process.once("SIGTERM", term);
        process.once("SIGINT", interrupt);
        child.once("error", (e) => resume(Effect.fail(e)));
        child.once("exit", (code, sig) =>
          resume(
            Effect.succeed(code ?? (sig ? 128 + constants.signals[sig] : 2)),
          ),
        );
        cleanup = () => {
          clearTimeout(killTimer);
          process.off("SIGTERM", term);
          process.off("SIGINT", interrupt);
          if (child.exitCode === null && !child.signalCode) forward("SIGKILL");
        };
      }).pipe(Effect.ensuring(Effect.sync(() => cleanup())));
    }),
  );
}
