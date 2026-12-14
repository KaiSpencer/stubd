import { rejects } from "node:assert/strict";

export async function closed(url: string) {
  await rejects(
    fetch(url, { keepalive: false, signal: AbortSignal.timeout(1000) }),
    { code: "ECONNREFUSED" },
  );
}
