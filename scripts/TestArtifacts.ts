import { Schema } from "effect";

const integrations = Schema.Literal("--integrations");
const channel = Schema.Literals(["pinned", "minimum", "latest"]);
const runner = Schema.Literals(["vitest", "playwright", "jest", "bun"]);
const args = Schema.Union([
  Schema.Tuple([]),
  Schema.Tuple([integrations]),
  Schema.Tuple([integrations, channel]),
  Schema.Tuple([integrations, channel, runner]),
]);
const [mode, version = "pinned", selected = ""] = Schema.decodeUnknownSync(
  args,
)(process.argv.slice(2));

// Explicit paths keep packed consumers out of ordinary source test discovery.
const result = Bun.spawnSync(
  [
    process.execPath,
    "test",
    "--aot",
    "--parallel=2",
    "--concurrent",
    "--max-concurrency=2",
    ...(mode ? [] : ["./tests/artifacts/Sdk.ts"]),
    "./tests/artifacts/Runners.ts",
  ],
  {
    env: {
      ...process.env,
      STUBD_TEST_CHANNEL: version,
      STUBD_TEST_RUNNER: selected,
    },
    stdout: "inherit",
    stderr: "inherit",
  },
);
process.exitCode = result.exitCode ?? 1;
