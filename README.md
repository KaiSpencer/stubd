# stubd

**API mocking built from the ground up for agentic workflows.**

Coding agents can simulate rate limits and outages, then verify how your app recovers.

[Documentation](https://stubd.vercel.app/) · [Quickstart](https://stubd.vercel.app/quickstart) · [Agent setup](https://stubd.vercel.app/guides/agents)

## Give your agent a mock API

Install the [mock-http-api skill](https://github.com/stubd/stubd/tree/main/plugins/stubd/skills/mock-http-api) with Node.js and npm on macOS or Linux.

```sh
npx skills add stubd/stubd --skill mock-http-api
```

Start a fresh session in Codex or Claude Code and try this prompt.

> Make the inventory API return 429 with `Retry-After: 1`, then return
> `{"available":true}`. Run our client against the mock. If it fails, fix it
> and rerun the same scenario. Verify that the client retries exactly once
> and reports the item as available. Stop the mock when you're done.

![Codex runs a sample inventory client that fails on HTTP 429, adds a retry, then confirms the item is available and stubd recorded two requests.](assets/retry.gif)

Your agent needs shell access and a way to point the client at a local URL.
The client runs its real HTTP code. stubd records what it sent.

## What can you test?

| Simulate | Ask your agent to check |
| --- | --- |
| Rate limit (429) | Does the client wait for `Retry-After` before retrying? |
| Outage (503) | Does the client recover when the API comes back? |
| Slow response | Does the app show cached data when the request times out? |
| Expired token (401) | Does the client refresh its token and retry only once? |
| Strict request matching | Does the client send the expected headers and JSON body? |
| An API still in development | Can the UI handle both empty and populated results? |

## Under the hood

Run the same scenario from your terminal. The first request gets a rate limit.
Every subsequent request gets the stock response.

```sh
npx stubd get :2222/stock --status 429 --header 'Retry-After: 1' \
  --then '{"json":{"available":true}}'
```

Point your client's base URL at `http://127.0.0.1:2222` and run one stock lookup.
Check that it reports the item as available, then verify the retry.

```sh
npx stubd requests :2222
npx stubd verify :2222/stock --method GET --times 2
npx stubd stop :2222
```

Two requests confirm a single retry. Use `"expect": { "times": 2, "backoffMs": [1000] }` with `stubd run` to check the client waits a second after the mock is ready to respond. See [recovery scenarios](https://stubd.vercel.app/guides/fixtures#test-recovery-and-order) for resets, streaming and request order.
See the [retry walkthrough](https://stubd.vercel.app/recipes/codex) for a script with automatic cleanup.

## Built for agents

- **Discover commands.** `npx stubd describe` exposes commands and schemas. Use `--format json` for machine-readable CLI results.
- **Run in parallel.** Use `:0` to allocate a free port and set `STUBD_SESSION` to isolate each run.
- **Diagnose failures.** [Match requests](https://stubd.vercel.app/guides/matching) by method, path, query, headers or JSON body. Unmatched requests return 404. Inspect them with `npx stubd requests :2222 --matched false`.
- **Clean up interrupted runs.** Add `--ttl-ms 60000` when creating a server to expire it after a minute.

## Connect your agent

Follow the [setup guide for Codex, Claude Code or Cursor](https://stubd.vercel.app/guides/agents) to install a plugin or connect over MCP.
For clients that use `mcpServers`, add this configuration and restart the client.

```json
{
  "mcpServers": {
    "stubd": {
      "command": "npx",
      "args": ["--yes", "stubd", "mcp"]
    }
  }
}
```

The agent still needs a way to run your client against the local server.
Try the [Claude Code permissions test](https://stubd.vercel.app/recipes/claude-code) or [Playwright example](https://stubd.vercel.app/recipes/playwright).

## Reuse a mock API

Save this as `shop.stubd.json` and point your client at `SHOP_URL`. The schema provides editor suggestions.

```json
{
  "$schema": "https://stubd.vercel.app/schemas/v1.json",
  "version": 1,
  "routes": [
    {
      "method": "GET",
      "path": "/products/:id",
      "expect": { "times": 1 },
      "response": { "json": { "id": "{{params.id}}", "available": true } }
    }
  ]
}
```

```sh
npx stubd validate shop.stubd.json
npx stubd run shop.stubd.json --strict --env SHOP_URL -- npm test
```

This run requires exactly one request to the product route. `--strict` also fails the run on unmatched requests. Add `--format json` before the separator for a CI report on stdout with child logs on stderr. Each run gets a free port and closes the mock when the command exits. For live editing use `npx stubd start shop.stubd.json --watch`. See [fixtures and templates](https://stubd.vercel.app/guides/fixtures) for export, reload and SDK examples.

## In tests

Import `test` and `expect` from `stubd/vitest`, `stubd/playwright`, `stubd/bun` or `stubd/jest`. Each test gets an isolated server and automatic cleanup. See the setup guides for [Vitest](https://stubd.vercel.app/recipes/vitest), [Playwright](https://stubd.vercel.app/recipes/playwright), [Bun](https://stubd.vercel.app/recipes/bun) and [Jest ESM](https://stubd.vercel.app/recipes/jest).

```ts
import { test, expect } from "stubd/vitest"

test("creates one order", async ({ api }) => {
  await api.post("/orders", { status: 201 })
  const response = await fetch(api.url + "/orders", { method: "POST" })
  expect(response.status).toBe(201)
  await expect(api).toHaveReceived("POST", "/orders")
})
```

### Standalone SDK

Install the SDK with `npm install -D stubd`. Each test gets a free port and
`await using` closes the server when the test ends.

```ts
import assert from "node:assert/strict"
import { stub } from "stubd"

await using api = await stub()
const route = await api.get("/orders/42/status", { text: "pending" })
const status = async () => (await fetch(route.url)).text()

assert.equal(await status(), "pending")
await api.get("/orders/42/status", { text: "shipped" })
assert.equal(await status(), "shipped")
await api.verify({ method: "GET", path: "/orders/42/status", times: 2 })
assert.deepEqual(await api.requests({ matched: false }), [])
```

See the [JavaScript](https://stubd.vercel.app/guides/javascript) and
[Effect](https://stubd.vercel.app/guides/effect) guides for complete tests.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
