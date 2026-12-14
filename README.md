# stubd

**HTTP mocking for developers and coding agents.**

stubd is a local HTTP mocking framework. Define responses from your terminal, in
your tests or through a coding agent. Your app makes real HTTP requests, and you
control what comes back.

[Documentation](apps/docs/src/pages/index.mdx) · [Quickstart](apps/docs/src/pages/quickstart.mdx) · [Agent setup](apps/docs/src/pages/guides/agents.mdx)

## Try it with Node.js and npm

```sh
npx stubd get :2222/stock --text available
curl http://127.0.0.1:2222/stock  # available

npx stubd get :2222/stock --text sold-out
curl http://127.0.0.1:2222/stock  # sold-out

npx stubd stop :2222
```

stubd serves text for exact GET paths on `127.0.0.1`. Unmatched requests return 404.

## Connect a coding agent

Follow the [Codex, Claude Code or Cursor setup guide](apps/docs/src/pages/guides/agents.mdx).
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
```

See the [JavaScript](apps/docs/src/pages/guides/javascript.mdx) and
[Effect](apps/docs/src/pages/guides/effect.mdx) guides for complete tests.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
