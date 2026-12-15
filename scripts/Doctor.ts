import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import workspace from "../package.json";

function check(ok: boolean, label: string, fix: string) {
  if (ok) console.log(`OK  ${label}`);
  else {
    console.error(`FAIL  ${label}. ${fix}`);
    process.exitCode = 1;
  }
}

function pin(file: string) {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

function probe(command: string, ...args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 5000 });
  return result.status === 0 ? result.stdout.trim() : "";
}

const version = pin(".bun-version");
const revision = pin(".bun-revision");
const manager = `bun@${version}`;
check(
  /^\d+\.\d+\.\d+-canary\.\d{8}\.\d+$/.test(version) &&
    /^[a-f0-9]{9}$/.test(revision),
  "Dated Bun package and revision pins",
  "Restore .bun-version and .bun-revision from git.",
);
check(
  workspace.packageManager === manager,
  `packageManager is ${workspace.packageManager}`,
  `Set packageManager in package.json to ${manager} to match .bun-version.`,
);
check(
  revision.length > 0 && Bun.revision.startsWith(revision),
  `Bun ${Bun.version}+${Bun.revision.slice(0, 9)} (${process.platform}/${process.arch})`,
  `Install ${manager} with npm and check bun --revision ends in +${revision}.`,
);

const node = probe(
  "node",
  "--input-type=module-typescript",
  "-e",
  "const version: string = process.version; await using resource = { async [Symbol.asyncDispose]() {} }; console.log(version)",
);
check(
  Boolean(node),
  `Node ${node} TypeScript stripping and async disposal`,
  "Put Node 26 on PATH.",
);
const npm = probe("npm", "--version");
check(
  Boolean(npm),
  `npm ${npm}`,
  "Install npm with Node and check npm --version on PATH.",
);

const missing = [
  ...Object.keys(workspace.devDependencies).map(
    (name) => `node_modules/${name}/package.json`,
  ),
  "node_modules/.bin/effect-tsgo",
  "apps/docs/node_modules/.bin/vocs",
].filter((path) => !existsSync(path));
check(
  !missing.length,
  missing.length
    ? `Missing ${missing.join(", ")}`
    : "Workspace dependencies and build tools",
  "Run bun install --frozen-lockfile.",
);

const temp = tmpdir();
try {
  rmSync(mkdtempSync(join(temp, "stubd-doctor-")), { recursive: true });
  check(true, `Temporary directory ${temp}`, "");
} catch {
  check(
    false,
    `Cannot create and remove directories in ${temp}`,
    "Set TMPDIR to a writable directory with free space.",
  );
}
