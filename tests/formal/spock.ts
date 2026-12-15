import { resolve } from "node:path";

type Domain = "session" | "engine" | "history" | "rpc";
type State = Readonly<Record<string, number | boolean>>;

export function spock(domain: Domain, args: string[], input = "") {
  const binary = resolve("node_modules/.bin/spock");
  const result = Bun.spawnSync([binary, ...args, "--model", domain], {
    stdin: Buffer.from(input),
    timeout: 5000,
  });
  if (!result.success)
    throw new Error(
      [domain, result.stderr.toString(), result.stdout.toString(), input].join(
        "\n",
      ),
    );
  return result.stdout.toString();
}

export const spec = (domain: Domain) =>
  `tests/formal/${domain}/${domain}.spock`;

// Record observations only. The model independently computes expected states.
export function trace(domain: Domain) {
  const lines: string[] = [];
  return {
    observe(action: string, state: State) {
      lines.push(JSON.stringify({ action, state }));
    },
    check() {
      spock(domain, ["trace", spec(domain), "-"], lines.join("\n") + "\n");
    },
  };
}
