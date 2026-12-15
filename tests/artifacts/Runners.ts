import { Effect, FileSystem } from "effect";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { testEffect } from "../contracts/effect";
import { services } from "../../packages/platform-bun/src";
import {
  bun,
  bunTypes,
  run,
  install,
  checkPeers,
  typecheck,
  project,
  deadline,
} from "./Fixture";
import sdk from "../../packages/stubd/package.json";
import workspace from "../../package.json";

const channel = process.env["STUBD_TEST_CHANNEL"] ?? "pinned";
const selected = process.env["STUBD_TEST_RUNNER"];
function peer(name: keyof typeof sdk.peerDependencies) {
  const range = sdk.peerDependencies[name];
  const version =
    channel === "pinned"
      ? workspace.devDependencies[name]
      : channel === "minimum"
        ? range.replace(/^\^/, "")
        : range;
  return name + "@" + version;
}

const suites = [
  [
    "playwright",
    [peer("@playwright/test")],
    "playwright.spec.mts",
    "stock.spec.mjs",
  ],
  [
    "jest",
    [peer("jest"), peer("@jest/globals")],
    "jest.test.mjs",
    "orders.test.mjs",
  ],
  ["vitest", [peer("vitest")], "vitest.test.mts", "orders.test.mjs"],
  ["bun", [bunTypes], "bun.test.mts", "orders.test.mjs"],
] as const;
for (const [name, packages, file, recipe] of suites) {
  if (selected && selected !== name) continue;
  testEffect(
    "integration " + name,
    services,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* project(name);
      yield* install(dir, ...packages);
      yield* checkPeers(dir, packages);
      yield* fs.copyFile("tests/integrations/" + file, resolve(dir, file));
      yield* typecheck(dir, file);
      const page = yield* fs.readFileString(
        "apps/docs/src/pages/recipes/" + name + ".mdx",
      );
      const snippet = /^```js\n([\s\S]*?)^```$/m.exec(page)?.[1];
      assert(snippet, "Missing recipe for " + name);
      yield* fs.writeFileString(resolve(dir, recipe), snippet);
      const bin = resolve(dir, "node_modules/.bin", name);
      if (name === "bun") {
        if (channel === "pinned") yield* run([bun, "test"], dir);
        else {
          const version = channel === "minimum" ? "bun@1.4.5" : "bun@1";
          yield* run(["npx", "--yes", version, "test"], dir);
        }
      } else if (name === "vitest") yield* run([bin, "run"], dir);
      else if (name === "playwright") {
        yield* run([bin, "install", "chromium", "--only-shell"], dir);
        yield* run([bin, "test", "--fully-parallel", "--workers=2"], dir);
      } else {
        yield* run([bin, "--version"], dir);
        yield* run(
          ["node", "--experimental-vm-modules", bin, "--runInBand"],
          dir,
        );
        // Check all matcher types together only after isolated Jest succeeds.
        if (selected) return;
        yield* install(dir, peer("vitest"), peer("@playwright/test"), bunTypes);
        for (const [, , other] of suites)
          yield* fs.copyFile(
            "tests/integrations/" + other,
            resolve(dir, other),
          );
        yield* typecheck(dir, ...suites.map(([, , f]) => f));
      }
    }),
    deadline,
  );
}
