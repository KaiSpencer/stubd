# stubd

Give a local HTTP endpoint a response from your shell, coding agent, or test.
Serve JSON, text or an empty response for an exact HTTP method and path on IPv4 loopback.

## Try it from the checkout

Use the dated Bun canary in .bun-version. No global installation of stubd is needed.

```sh
bun install --frozen-lockfile
export STUBD_SESSION=demo-$$
bun run dev get :2222/hello --text 'hello' --format json
curl http://127.0.0.1:2222/hello
bun run dev stop :2222 --format json
```

For parallel tasks, use `:0/hello` to allocate a port. Read the returned
`url` and `port`. Use that concrete port for subsequent edits and cleanup.
Every request for port zero allocates another listener.

```json
{"_tag":"Registered","port":2222,"url":"http://127.0.0.1:2222/hello","action":"created"}
```

Reapplying a rule gives `unchanged` or `updated`. Queries are ignored.
Trailing slashes matter. Use a single leading slash because HTTP clients can collapse repeated leading slashes. Unmatched methods and paths return 404. Use
percent-encoded paths without dot segments. Stopping a port removes every
route on that listener. Repeating stop returns `absent`.

## Mock an API

```sh
bun run dev post :2222/payments --status 201 --json '{"id":"pay_123"}' --header 'Location: /payments/pay_123'
bun run dev get :2222/payments --status 429 --header 'Retry-After: 30' --json '{"error":"rate_limited"}'
bun run dev delete :2222/payments/pay_123 --status 204
curl -i -X POST http://127.0.0.1:2222/payments
bun run dev stop :2222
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

## Agents

Run `bun run dev describe` for JSON schemas and executable argument arrays.
Use `--format json` for one result on stdout. Expected failures exit 2 with a code,
message and suggestion. Invalid targets include field-level issues. Unexpected
internal failures exit 1. A deadline (`REQUEST_TIMEOUT`) or lost reply
(`OUTCOME_UNKNOWN`) means the command may already have succeeded. Stubd
does not retry it. Repeating a port-zero request can create a second listener.

Configure an MCP stdio client with command `bun`
and arguments `["/absolute/path/to/stubd/apps/cli/src/main.ts","mcp"]`.
Use the MCP `stub` tool with arguments like
`{"port":0,"method":"POST","path":"/payments","status":201,"json":{"id":1},"headers":{"X-Id":"1"}}`.
Use `stop` with the returned port. The original `get` tool still accepts
`port`, `path` and `text` for simple text responses.

The CLI and MCP share a local daemon by session. Set `STUBD_SESSION` or pass
`--session` (1–40 letters, digits, underscores or hyphens, default `default`).
Give each task its own session and always stop its ports. The daemon exits
after the last listener stops. Rules live in memory and survive client exit.
Other processes on the machine can read the HTTP responses. Use synthetic data.

## In tests

The SDK owns its listener in process. It needs no daemon or project config.
The local build provides `stubd` and `stubd/effect` via conditional exports.

```ts
import { stub } from "stubd"

await using api = await stub()
const route = await api.get("/hello", { text: "hello" })
console.log(await (await fetch(route.url)).text())
await api.post("/payments", { status: 201, json: { id: "pay_123" } })
await api.delete("/payments/pay_123", { status: 204 })
```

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
and throw on invalid input. The encoded rule format changed from `Text` to `Static`. Regenerate previously saved
rules and stop any running development daemon before upgrading.

```ts
import { Effect } from "effect"
import { Stubd } from "stubd/effect"

const test = Effect.scoped(Effect.gen(function* () {
  const api = yield* Stubd.make()
  const route = yield* api.patch("/items/1", { status: 200, json: { updated: true } })
  return yield* Effect.promise(() => fetch(route.url, { method: "PATCH" }).then(r => r.json()))
}))
```

See [the consumer test](examples/consumer.mts) and [contributor guide](CONTRIBUTING.md).
Local development only. The CLI uses Unix sockets. Windows support is unverified.
MIT licensed.
