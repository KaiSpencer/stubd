import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { pin, prune } from "../../scripts/ArtifactCache";

test("eviction keeps active readers and limits each artifact kind independently", () => {
  const root = mkdtempSync(resolve(tmpdir(), "stubd-cache-"));
  try {
    const add = (key: string, file: string) => {
      const dir = resolve(root, key.repeat(64));
      mkdirSync(dir);
      const path = resolve(dir, file);
      if (file !== "stubd")
        mkdirSync(resolve(dir, "node_modules/stubd"), { recursive: true });
      writeFileSync(path, "");
      return dir;
    };
    const old = add("a", "stubd");
    const release = pin(old);
    if (!release) throw new Error("Could not pin artifact");
    const fresh = add("b", "stubd");
    const sdk = add("c", "node_modules/stubd/package.json");
    utimesSync(old, 1, 1);
    prune(root, 1);
    expect(existsSync(old)).toBeTrue();
    release();
    utimesSync(old, 1, 1);
    prune(root, 1);
    expect(existsSync(old)).toBeFalse();
    expect(existsSync(fresh)).toBeTrue();
    expect(existsSync(sdk)).toBeTrue();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
