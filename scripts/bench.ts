// Local process-level smoke benchmark. Each round starts a fresh session.
// The machine's filesystem caches are warm after the first run.
import { statSync } from "node:fs";
import { cpus } from "node:os";
import { freePort } from "../test/helpers";

const median = (samples: number[]) =>
  samples.toSorted((a, b) => a - b)[Math.floor(samples.length / 2)];
console.log(process.platform, process.arch, cpus()[0].model, Bun.version);
for (const binary of ["dist/stubd", "dist/stubd-aot"]) {
  const cold: number[] = [],
    replace: number[] = [],
    query: number[] = [];
  for (let i = 0; i < 11; i++) {
    const env = { ...process.env, STUBD_SESSION: crypto.randomUUID() };
    const addr = ":" + freePort() + "/a";
    function cli(...args: string[]) {
      const r = Bun.spawnSync([binary, ...args], { env, timeout: 5000 });
      if (r.exitCode !== 0) throw Error(r.stderr.toString());
      return r.stdout.toString();
    }
    try {
      const start = performance.now();
      cli("get", addr, "--text", "ok");
      const r = await fetch("http://127.0.0.1" + addr, { keepalive: false });
      if ((await r.text()) !== "ok") throw Error("Unexpected response");
      const ready = performance.now();
      cli("get", addr, "--status", "503");
      const updated = performance.now();
      const result = cli("requests", addr, "--format", "json");
      const end = performance.now();
      if (JSON.parse(result).data.attempts.length !== 1)
        throw Error("Lost attempt");
      cold.push(ready - start);
      replace.push(updated - ready);
      query.push(end - updated);
    } finally {
      cli("stop");
    }
  }
  console.log(
    binary,
    JSON.stringify({
      bytes: statSync(binary).size,
      samples: cold.length,
      medianMs: {
        firstResponse: median(cold),
        replace: median(replace),
        query: median(query),
      },
    }),
  );
}
