# stubd

**Local HTTP mocking for coding agents.**

Give your agent control over what an API returns. It can create a local endpoint
through MCP or the CLI, change the response between requests, and clean up when
the task is done. Point your app at the returned URL and use its usual HTTP client.

You can also run stubd from your shell or inside a test with the TypeScript SDK.

[Documentation](apps/docs/src/pages/index.mdx) · [Quickstart](apps/docs/src/pages/quickstart.mdx) · [Agent setup](apps/docs/src/pages/guides/agents.mdx)

```sh
stubd get :2222/orders/42/status --text pending
curl http://127.0.0.1:2222/orders/42/status  # pending

stubd get :2222/orders/42/status --text shipped
curl http://127.0.0.1:2222/orders/42/status  # shipped

stubd stop :2222
```

Today, stubd serves static text for exact GET paths on `127.0.0.1`.
Unmatched requests return 404.

## Run it locally

From the repository root, use the [pinned Bun canary](.bun-version) to build
the CLI and add it to your current shell.

```sh
bun install --frozen-lockfile
bun run build:local
export PATH="$PWD/dist:$PATH"
```

You can now run the example above. To skip the build, use `bun run dev`
in place of `stubd`.

## Give your agent an endpoint

> Stub GET /orders/42/status on a free port. Have it return pending, then
> point the app at it. Change the response to shipped on the same URL and
> check that the order page updates. Stop the stub when you're done.

### Over MCP

Add stubd to your client's stdio configuration. Replace the sample path
with the absolute path to your local build.

```json
{
  "mcpServers": {
    "stubd": {
      "command": "/absolute/path/to/stubd/dist/stubd",
      "args": ["mcp"],
      "env": { "STUBD_SESSION": "orders" }
    }
  }
}
```

The agent calls `get` with `{"port":0,"path":"/orders/42/status","text":"pending"}`.
It gets back a URL and a port. It can call `get` again with that port to
change the response, then `stop` with the port to close the listener.

The CLI and MCP share stubs in the same session. If the agent got port
`49152`, you can take over from your terminal while the app is running.

```sh
stubd get :49152/orders/42/status --text shipped --session orders
```

### From the shell

Agents with shell access can run `stubd describe` for JSON schemas and
executable argument arrays. Use `--format json` for one result on stdout.

```sh
stubd get :0/orders/42/status --text pending --format json
```

```json
{"_tag":"Registered","port":49152,"url":"http://127.0.0.1:49152/orders/42/status","action":"created"}
```

**Use the returned port for edits and cleanup.** Each request for port
zero opens a new listener. Give parallel tasks separate sessions with
`STUBD_SESSION` or `--session`.

## In tests

The SDK starts an in-process server on a free port. `await using` closes
it when the scope ends. No daemon or project configuration is needed.

Install the tarball from `bun run build:local` in your test project with
`bun add /absolute/path/to/stubd/dist/stubd.tgz`.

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

### Reusable rules

For reusable rules, build a description before opening a listener. The same
rule can be registered on multiple servers. Both SDKs accept `api.use(rule)`.

```ts
import { Http, Response as Reply, Rule, stub } from "stubd"

const health = Http.get("/health").pipe(Rule.respond(Reply.text("ok")))
const saved = JSON.stringify(Rule.encode(health))

await using api = await stub()
const route = await api.use(Rule.decode(JSON.parse(saved)))
console.log(await (await fetch(route.url)).text()) // ok
```

`Reply.text` describes a response. The alias leaves the native Fetch
`Response` name available. Constructors and `Rule.decode` validate synchronously
and throw on invalid input. The JSON representation may change during development.

### Effect

```ts
import { Effect } from "effect"
import { Stubd } from "stubd/effect"

const test = Effect.scoped(Effect.gen(function* () {
  const api = yield* Stubd.make()
  const route = yield* api.get("/hello", { text: "hello" })
  return yield* Effect.promise(() => fetch(route.url).then(r => r.text()))
}))
```

See the [consumer test](examples/consumer.mts) for both SDKs.

## Reference

- **Matching.** Query strings are ignored. Trailing slashes matter. Use
  percent-encoded paths with a single leading slash and no dot segments.
- **Updates.** Registering a route returns `created`, `unchanged` or `updated`.
  Stopping a port removes all its routes. Repeating `stop` returns `absent`.
- **Sessions.** The default session is `default`. Names accept 1–40 letters,
  digits, underscores or hyphens. Stubs stay in memory after the CLI or MCP
  client exits. Stop your ports when done. The daemon exits after the last
  listener stops.
- **CLI errors.** Expected failures exit 2 with a code, message and suggestion.
  Invalid targets include field-level issues. Internal failures exit 1.
  A timeout (`REQUEST_TIMEOUT`) or lost reply (`OUTCOME_UNKNOWN`) means the
  command may have succeeded. Stubd does not retry it.
- **Local use.** Other processes on the machine can read responses. Use
  synthetic data. The CLI uses Unix sockets. Windows support is unverified.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
