# stubd

**The other side of curl.**

Create a local HTTP mock server in one command. Simulate failures and verify what your app sent.

Return a rate limit on the first request and a successful response on the next.
Change responses from your terminal, in tests or through a coding agent.

[Documentation](https://stubd.vercel.app/) · [Quickstart](https://stubd.vercel.app/quickstart) · [Agent setup](https://stubd.vercel.app/guides/agents)

## Mock an endpoint

Use Node.js on macOS or Linux (tested on Node 26). Run the commands below
with `npx`, or install once with `npm install -g stubd` and use `stubd` directly.

```sh
npx stubd get :2222/stock --text available
curl http://127.0.0.1:2222/stock  # available

npx stubd get :2222/stock --text sold-out
curl http://127.0.0.1:2222/stock  # sold-out

npx stubd requests :2222
npx stubd verify :2222/stock --method GET --times 2
npx stubd stop :2222
```

Mock [seven HTTP methods](https://stubd.vercel.app/reference/cli) with JSON,
text or empty responses, custom status codes and headers. [Match requests](https://stubd.vercel.app/guides/matching)
by method, path parameters, query, headers or JSON body on `127.0.0.1`. Unmatched requests return 404.

## Test retries

```sh
npx stubd get :0/stock --status 503 --then '{"text":"available","delayMs":50}' --ttl-ms 60000 --format json
```

Point the client at the returned URL. The first GET fails, then each GET returns
`available` after a 50 ms delay. The listener expires after a minute.
See the [complete retry check](https://stubd.vercel.app/recipes/codex) for verification and cleanup.

## Connect a coding agent

Give Claude Code or Codex the [mock-http-api skill](https://github.com/stubd/stubd/tree/main/plugins/stubd/skills/mock-http-api) to run a local test with the CLI.

```sh
npx skills add stubd/stubd --skill mock-http-api
```

> Make the inventory API return 503 once and then recover. Run the real client, verify it retried once and stop the mock.

See the [Codex retry recipe](https://stubd.vercel.app/recipes/codex), [Claude Code permissions test](https://stubd.vercel.app/recipes/claude-code) or [Playwright example](https://stubd.vercel.app/recipes/playwright).

Follow the [Codex, Claude Code or Cursor setup guide](https://stubd.vercel.app/guides/agents).
For clients that use `mcpServers`, add this configuration.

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

Restart the client and ask your agent to mock `GET /stock` on a free port,
verify the response and stop the server. Verification needs a shell or an
HTTP tool that can reach the local server. Agents with shell access can also
use `npx stubd describe` to discover commands and schemas.

## In tests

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
