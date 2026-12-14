# stubd

**Simple HTTP mocking for the agentic era.**

Give your app a real URL before the API is ready. Start a stub from the CLI,
ask your agent to change it over MCP, or spin one up inside a test with the
TypeScript SDK. Your app makes ordinary HTTP requests.

```sh
stubd get :2222/orders/42/status --text pending
curl http://127.0.0.1:2222/orders/42/status  # pending

stubd get :2222/orders/42/status --text shipped
curl http://127.0.0.1:2222/orders/42/status  # shipped

stubd stop :2222
```

Stubd serves static JSON, text and empty responses for exact methods and paths on `127.0.0.1`.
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

## Mock an API

```sh
stubd post :2222/payments --status 201 --json '{"id":"pay_123"}' --header 'Location: /payments/pay_123'
stubd get :2222/payments --status 429 --header 'Retry-After: 30' --json '{"error":"rate_limited"}'
stubd delete :2222/payments/pay_123 --status 204
curl -i -X POST http://127.0.0.1:2222/payments
stubd stop :2222
```

- Use `get`, `post`, `put`, `patch`, `delete`, `head` or `options`. Each method
  has its own rule at a given path. HEAD needs an explicit rule. Request
  bodies and headers do not affect matching.
- Supply `--text` or `--json` for a body. The default status is 200. JSON
  accepts any JSON value, including `null`. For an empty response, supply
  only a status and optional headers. HEAD and statuses 204, 205 and 304
  require empty responses. Status codes range from 200 to 599.
- Repeat `--header 'Name: value'` for distinct headers. Header names are
  case-insensitive and values must be single-line ASCII. You can override
  the default `text/plain; charset=utf-8` or `application/json` content type.
  The server manages framing and connection headers such as `Content-Length`.
  Omit `Content-Encoding` because the server sends uncompressed bodies.
  A custom `Content-Type` must be nonempty.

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

For any supported method, use the `stub` tool with arguments such as
`{"port":0,"method":"POST","path":"/orders","status":201,"json":{"id":42},"headers":{"Location":"/orders/42"}}`.

For a simple text response, the agent calls `get` with `{"port":0,"path":"/orders/42/status","text":"pending"}`.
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

const payment = Http.post("/payments").pipe(
  Rule.respond(Reply.json({ id: "pay_123" }).pipe(
    Reply.status(201),
    Reply.header("X-Request-Id", "req_123"),
  )),
)
const saved = JSON.stringify(Rule.encode(payment))

await using api = await stub()
const route = await api.use(Rule.decode(JSON.parse(saved)))
console.log(await (await fetch(route.url, { method: "POST" })).json())
```

`Reply.text("ok")`, `Reply.json(value)` and `Reply.empty(204)` describe responses. The alias leaves the native Fetch
`Response` name available. Constructors and `Rule.decode` validate synchronously
and throw on invalid input. The encoded rule format may change during development. Regenerate saved rules
from earlier builds. If you see `INCOMPATIBLE_PROTOCOL`, stop the session's
listeners with the previous CLI or choose another session.

### Effect

```ts
import { Effect } from "effect"
import { Stubd } from "stubd/effect"

const test = Effect.scoped(Effect.gen(function* () {
  const api = yield* Stubd.make()
  const route = yield* api.patch("/items/1", { status: 200, json: { updated: true } })
  return yield* Effect.promise(() => fetch(route.url, { method: "PATCH" }).then(r => r.json()))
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
  Each field issue includes a stable code, path, message and suggestion.
  For example, a body on a 204 response yields `BODY_NOT_ALLOWED`.
  Internal failures exit 1.
  A timeout (`REQUEST_TIMEOUT`) or lost reply (`OUTCOME_UNKNOWN`) means the
  command may have succeeded. Stubd does not retry it.
- **Local use.** Other processes on the machine can read responses. Use
  synthetic data. The CLI uses Unix sockets. Windows support is unverified.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
