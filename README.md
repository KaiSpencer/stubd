# stubd

**The other side of curl.**

Give a local HTTP endpoint a response, point your app at it, then see exactly what it sent. Script two failures followed by a success, check whether a retry changed the payload, or wait for a webhook without writing a polling loop.

Local proof of concept built with Bun and Effect 4. No published package. [MIT](LICENSE).

## Try it

From this checkout, with Bun installed:

```sh
bun install --frozen-lockfile
bun run build
export PATH="$PWD/dist:$PATH"

stubd get :2222/hello --text 'Hello world'
curl http://127.0.0.1:2222/hello
stubd requests
stubd stop :2222
```

The first route starts a background daemon. Repeat the command with a new response to change the live endpoint. The daemon exits shortly after its last listener stops.

## Did the client retry the same payment?

Run this in a fresh session on an unused port. The loop simulates a client that accidentally changes its idempotency key on the last retry.

```sh
export STUBD_SESSION="checkout-$$"
stubd post :2222/payments --sequence 503,503,200
for key in A A B; do
  curl -s -o /dev/null -w '%{http_code}\n' \
    -H "Idempotency-Key: $key" -d 'amount=20' http://127.0.0.1:2222/payments
done

stubd wait post :2222/payments --count 3 --timeout 10s
stubd requests :2222/payments
stubd diff 1 3
stubd assert post :2222/payments --count 3 --same-header Idempotency-Key --same-body
```

The last command intentionally exits 1 with `idempotency-key changed on #3 compared with #1`. Run `stubd reset :2222`, repeat the loop with `A A A`, and rerun the assertion. It should pass. Finish with `stubd stop` and `unset STUBD_SESSION`.

## Command guide

| Task | Command |
| --- | --- |
| Return JSON | `stubd get :2222/users --json '[]'` |
| Delay a UTF-8 text fixture | `stubd get :2222/users --file users.txt --delay 250ms` |
| Disconnect once, then recover | `stubd post :2222/payments --sequence disconnect,201` |
| View active routes | `stubd list` |
| Get structured attempt summaries | `stubd requests :2222 --format json` |
| Inspect header fingerprints | `stubd inspect 3` |
| Check for unexpected traffic | `stubd assert delete :2222/users --count 0` |
| Clear history and rewind sequences | `stubd reset :2222` |
| Stop all listeners in a session | `stubd stop --session checkout` |

Use `--session NAME` or `STUBD_SESSION` for parallel work. Each session owns its listeners. Choose distinct ports, or use `run` for automatic allocation.

### Disposable runs

```sh
stubd run --post /payments=503,503,200 --env PAYMENTS_URL -- bun test
```

The child receives a loopback base URL and a unique `STUBD_SESSION`. It can call stubd to inspect its own traffic. The wrapper forwards SIGINT and SIGTERM, preserves child exit status and drops the listeners and journal on exit. It runs a trusted command with your ordinary privileges.

### MCP

Configure a stdio server using your absolute path to the compiled binary.

```json
{
  "mcpServers": {
    "stubd": {
      "command": "/absolute/path/to/dist/stubd",
      "args": ["mcp", "--session", "checkout"]
    }
  }
}
```

Call `route` with `{"method":"POST","port":2222,"path":"/payments","sequence":[503,503,200]}`. Use `wait`, `assert`, `list`, `requests`, `inspect`, `diff`, `reset` and `stop` against that same session. The CLI can join with `--session checkout`. Closing MCP leaves interactive routes running until stopped. MCP accepts literal response data and cannot read fixture files or launch child commands.

## What the checks mean

- Exact method and path matching on IPv4 loopback. Query strings do not affect selection. Unmatched requests return 404. Sequence positions are reserved at arrival, before body completion and response delay. The final step repeats.
- `wait` counts arrivals since reset, including earlier requests. It returns when at least the requested count arrives. `assert` checks the current snapshot. Wait for the client to exit before checking exact totals. Missing headers fail equality. Body checks compare SHA-256 of the complete bytes.
- Each session retains the last 1,000 attempts across ports. Eviction marks the affected port and blocks exact checks until reset. IDs increase across resets during the lifetime of the daemon. The journal records server-side outcomes. A sent response does not prove the client received it.
- Paths and header names are visible. Header values become session-keyed fingerprints. Only body digests, sizes and query presence are retained. Keep secrets out of paths and CLI arguments. Other local processes can reach loopback listeners. A private Unix socket carries control commands.
- Use `--format json` for a result with `code`, `message` and optional `data`. Exit codes are 0 for success, 1 for a failed assertion or timeout and 2 for invalid input or unavailable evidence. The `run` wrapper passes through child output and status.

## Development

```sh
bun run check       # strict TypeScript
bun test            # run from source
bun run verify      # check, test source, build and test both local binaries
bun run bench       # local process timings after verify
```

See [verification notes](VERIFICATION.md) and the [original plan](PLAN.md). This prototype targets local HTTP on Unix. Programmable handlers, MSW compatibility, proxying and recording remain follow-up work.
