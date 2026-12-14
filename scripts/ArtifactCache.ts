import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { resolve } from "node:path";

// Each reader publishes its PID before checking the eviction flag. The
// evictor publishes its flag before checking readers, so one backs off.
function active(dir: string) {
  return readdirSync(dir).some((name) => {
    const pid = /^reader-(\d+)-/.exec(name)?.[1];
    if (!pid) return false;
    try {
      process.kill(Number(pid), 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== "ESRCH";
    }
  });
}
export function pin(dir: string) {
  const lease = resolve(
    dir,
    "reader-" + process.pid + "-" + crypto.randomUUID(),
  );
  try {
    mkdirSync(lease);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const release = () => rmSync(lease, { recursive: true, force: true });
  if (existsSync(resolve(dir, "retiring")) || !existsSync(lease)) {
    release();
    return;
  }
  const now = new Date();
  utimesSync(dir, now, now);
  return release;
}

export function prune(root: string, keep = 2) {
  // Ignore build staging directories and unrelated files.
  const entries = readdirSync(root)
    .filter((name) => /^[a-f0-9]{64}$/.test(name))
    .map((name) => resolve(root, name));
  for (const file of ["stubd", "node_modules/stubd/package.json"]) {
    const dirs = entries
      .filter((dir) => existsSync(resolve(dir, file)))
      .map((dir) => ({
        dir,
        time: statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? 0,
      }))
      .sort((a, b) => b.time - a.time);
    for (const { dir } of dirs.slice(keep)) {
      const flag = resolve(dir, "retiring");
      try {
        mkdirSync(flag);
      } catch (error) {
        if (
          ["ENOENT", "EEXIST"].includes(
            (error as NodeJS.ErrnoException).code ?? "",
          )
        )
          continue;
        throw error;
      }
      if (active(dir)) rmSync(flag, { recursive: true });
      else {
        const trash = resolve(root, "trash-" + crypto.randomUUID());
        renameSync(dir, trash);
        rmSync(trash, { recursive: true, force: true });
      }
    }
  }
}
