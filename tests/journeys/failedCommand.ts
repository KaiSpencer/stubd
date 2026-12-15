import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { shell, socketDir } from "./shell";

// Count HTTP requests, excluding the empty connection used for discovery.
export async function failedCommand(
  outcome: "timeout" | "dropped" | "incompatible",
  args: readonly string[],
) {
  const cli = shell({
    STUBD_REQUEST_MS: outcome === "timeout" ? "500" : "5000",
  });
  mkdirSync(socketDir, { recursive: true, mode: 0o700 });
  const calls: string[] = [];
  const server = createServer((request) => {
    const index = calls.push("") - 1;
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      calls[index] += chunk;
    });
    request.on("end", () => {
      if (outcome !== "timeout") request.socket.destroy();
    });
  });
  const version = outcome === "incompatible" ? 6 : 7;
  server.listen(`${socketDir}/v${version}-${cli.session}.sock`);
  await once(server, "listening");
  try {
    const error = await cli.invoke(2, ...args, "--format=json");
    return { calls, error };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
