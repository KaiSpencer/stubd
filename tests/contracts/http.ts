import { expect } from "bun:test";

export async function closed(url: string) {
  await expect(
    fetch(url, { keepalive: false, signal: AbortSignal.timeout(1000) }),
  ).rejects.toMatchObject({ code: "ECONNREFUSED" });
}
