# stubd

**Mock APIs in one command.**

stubd gives your app a local HTTP endpoint. You control what comes back.
Test how your app handles empty results, rate limits and server errors
without depending on a live API.

Change responses on the fly from your terminal, in your tests or through
a coding agent with MCP.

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

## Connect a coding agent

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
