import { expect } from "bun:test";

// Independent observations over real HTTP. Adapters only register the rule.
export async function contract(
  register: (
    path: string,
    text: string,
  ) => Promise<{ action: string; url: string }>,
) {
  const hello = await register("/hello", "Hello 🌍");
  expect(hello.action).toBe("created");
  const response = await fetch(hello.url + "?ignored=1");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toStartWith("text/plain");
  expect(await response.text()).toBe("Hello 🌍");
  for (const miss of [
    fetch(hello.url + "/"),
    fetch(hello.url, { method: "POST" }),
  ]) {
    const r = await miss;
    expect(r.status).toBe(404);
    await r.text();
  }
  expect((await register("/hello", "Hello 🌍")).action).toBe("unchanged");
  expect((await register("/hello", "")).action).toBe("updated");
  const empty = await fetch(hello.url);
  expect(empty.status).toBe(200);
  expect(await empty.text()).toBe("");
  const second = await register("/other", "second");
  expect(await (await fetch(second.url)).text()).toBe("second");
  expect(await (await fetch(hello.url)).text()).toBe("");
}
export async function closed(url: string) {
  await expect(
    fetch(url, { keepalive: false, signal: AbortSignal.timeout(1000) }),
  ).rejects.toThrow();
}
