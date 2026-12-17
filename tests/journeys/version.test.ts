import { expect, test } from "bun:test";
import { Schema } from "effect";
import { version } from "../../packages/stubd/package.json";
import { select } from "../e2e/targets";
import { mcp } from "./mcp";
import { shell } from "./shell";

// Verify runs the compiled binary, then the npm executable in process mode.
// Standalone E2E uses cached binaries independently of any local tarball.
const tarball =
  process.env["STUBD_BIN"] === "dist/stubd" ||
  process.env["STUBD_VIA"] === "process"
    ? "dist/stubd.tgz"
    : undefined;
const expected = tarball
  ? Schema.decodeUnknownSync(
      Schema.fromJsonString(
        Schema.Struct({
          name: Schema.Literal("stubd"),
          version: Schema.NonEmptyString,
        }),
      ),
    )((await Bun.$`tar -xOf ${tarball} package/package.json`.quiet()).text())
      .version
  : version;
const targets = select(process.env["STUBD_VIA"] ?? "all");

if (targets.includes("cli")) {
  test("CLI reports the package version", async () => {
    expect(expected).toBe(version);
    const cli = shell();
    const { status, out, err } = await cli.run("--version");
    expect(status, err).toBe(0);
    expect(out.trim()).toBe("stubd v" + expected);
  });
  test("describe reports the package version", async () => {
    expect(await shell().invoke(0, "describe")).toMatchObject({
      version: expected,
    });
  });
}

if (targets.includes("mcp"))
  test("MCP initialization reports the package version", async () => {
    expect(expected).toBe(version);
    const server = mcp(shell());
    try {
      expect(await server.initialize()).toMatchObject({
        serverInfo: { name: "stubd", version: expected },
      });
    } finally {
      await server.close();
    }
  });
