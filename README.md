# stubd

Give a local HTTP endpoint a response from your shell, coding agent, or test.
This first slice serves static text for an exact GET path on IPv4 loopback.

## Quick start

Use Node.js (tested on Node 26) on macOS or Linux.

```sh
npx stubd get :2222/hello --text 'hello'
curl http://127.0.0.1:2222/hello
npx stubd stop :2222
```

For the SDK, run `npm install -D stubd`. For an MCP stdio client, use
command `npx` with arguments `["-y", "stubd", "mcp"]`.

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

## Agents

Run `bun run dev describe` for JSON schemas and executable argument arrays.
Use `--format json` for one result on stdout. Expected failures exit 2 with a code,
message and suggestion. Invalid targets include field-level issues. Unexpected
internal failures exit 1. A deadline (`REQUEST_TIMEOUT`) or lost reply
(`OUTCOME_UNKNOWN`) means the command may already have succeeded. Stubd
does not retry it. Repeating a port-zero request can create a second listener.

From the checkout, configure an MCP stdio client with command `bun`
and arguments `["/absolute/path/to/stubd/apps/cli/src/main.ts","mcp"]`.
MCP exposes the same get and stop operations.

The CLI and MCP share a local daemon by session. Set `STUBD_SESSION` or pass
`--session` (1–40 letters, digits, underscores or hyphens, default `default`).
Give each task its own session and always stop its ports. The daemon exits
after the last listener stops. Rules live in memory and survive client exit.
Other processes on the machine can read the HTTP responses. Use synthetic data.

## In tests

The SDK owns its listener in process. It needs no daemon or project config.
The package provides `stubd` and `stubd/effect` via conditional exports.

```ts
import { stub } from "stubd"

await using api = await stub()
const route = await api.get("/hello", { text: "hello" })
console.log(await (await fetch(route.url)).text())
```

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
The CLI and MCP retain their existing `get` arguments.

```ts
import { Effect } from "effect"
import { Stubd } from "stubd/effect"

const test = Effect.scoped(Effect.gen(function* () {
  const api = yield* Stubd.make()
  const route = yield* api.get("/hello", { text: "hello" })
  return yield* Effect.promise(() => fetch(route.url).then(r => r.text()))
}))
```

See [the consumer test](examples/consumer.mts) and [contributor guide](CONTRIBUTING.md).
Local development only. The CLI uses Unix sockets. Windows support is unverified.
MIT licensed.
