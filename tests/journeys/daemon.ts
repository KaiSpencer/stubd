import { existsSync, rmSync } from "node:fs";
import type { shell } from "./shell";

// Retain a process handle even when the command's reply is lost. Startup
// and idle exit are exercised separately using the ordinary detached CLI.
export async function ownDaemon(cli: ReturnType<typeof shell>) {
  const path =
    "/tmp/stubd-" + process.getuid!() + "/v2-" + cli.session + ".sock";
  const child = cli.spawn("_daemon", cli.session);
  const stderr = new Response(child.stderr).text();
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 2000);
    try {
      await child.exited;
    } finally {
      clearTimeout(force);
      rmSync(path, { force: true });
    }
  };
  try {
    const end = performance.now() + 5000;
    while (!existsSync(path)) {
      if (child.exitCode !== null || child.signalCode !== null)
        throw new Error("Daemon exited: " + (await stderr));
      if (performance.now() >= end)
        throw new Error("Timed out waiting for the session socket");
      await Bun.sleep(10);
    }
    return { [Symbol.asyncDispose]: close };
  } catch (error) {
    await close();
    throw error;
  }
}
