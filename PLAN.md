# stubd v0.1 plan

## What should take one command?

A developer or agent should be able to ask for a particular HTTP response on localhost, then immediately use it from any language. No project setup, generated mock IDs or separate server startup. The client must support pointing its base URL at stubd.

Start with one question that ordinary request counts cannot answer. **When a client retries after two failures, does it send the same operation three times?** Use the [README walkthrough](README.md) as the first release test.

## Interface decisions

| Action | Proposed command |
| --- | --- |
| Create or replace a route | `stubd get :2222/users --json '[]'` |
| Serve a fixture with a delay | `stubd get :2222/users --file users.json --delay 250ms` |
| Program a recovery | `stubd post :2222/payments --sequence 503,503,200` |
| Inspect traffic | `stubd requests :2222/payments --format json` |
| Inspect one attempt | `stubd inspect 3` |
| Compare two attempts | `stubd diff 1 3` |
| Wait for traffic | `stubd wait post :2222/payments --count 3 --timeout 10s` |
| Check a completed run | `stubd assert post :2222/payments --count 3 --same-header Idempotency-Key --same-body` |
| Rewind the experiment | `stubd reset :2222` |
| Dispose of a listener | `stubd stop :2222` |

- A route is an HTTP method plus an exact path on a listener. Record the query separately. Replacing a route starts a new response sequence and keeps history. Reset clears that listener's history and rewinds its sequences.
- Assign sequence slots once per matched request in arrival order, before any delay. Repeat the last response until reset. Show extra calls in the journal so an exact count can catch them.
- Wait includes earlier attempts since reset and succeeds at **at least** the requested count. Assert checks an immediate snapshot. Check exact totals after the client exits. A missing header fails equality even when every request omitted it.
- Allocate attempt IDs across the session and never reuse them during its lifetime. Use `--format json` for machine output so `--json` can specify a response body. Use exit 0 for success, 1 for a failed check or wait timeout, and 2 for usage or operational errors.

## Build order

### 1. Prove the terminal workflow

Prototype in TypeScript with Bun. Test a compiled executable and Bun AOT on macOS and Linux before choosing the distribution build. Keep the CLI thin. A local daemon owns listeners, route state and the attempt journal. CLI and MCP use the same operations over a per-user local socket, kept separate from the HTTP listeners.

Bind to loopback by default. Start on demand and acknowledge a route only once it can receive traffic. Handle simultaneous first commands, stale sockets and occupied ports. An existing unrelated process must be left alone.

**Exit test** — From an empty directory, create a route, curl it, replace it without restarting, curl it again and stop it. Verify the port is free and the idle daemon exits. Repeat with two concurrent clients.

### 2. Make failures observable

Write the journal entry as soon as the HTTP server accepts a request, before matching or injecting a fault. Track the received request, selected route, intended response and observed outcome separately. An unmatched route, injected 503, deliberate disconnect and client cancellation must all leave evidence. A server write alone cannot establish that the client received the response.

Keep history bounded and in memory by default. Mark partial bodies and evicted history explicitly. Never pass a check when evidence required for it is missing. Compare complete body digests for byte equality. Redact sensitive headers and omit bodies and query values from default output. Show stable per-session labels when comparing sensitive values.

**Exit test** — Use a separate HTTP client to send keys A, A, B. Confirm the client sees 503, 503, 200 and the journal contains all three attempts. The count must pass and key equality must fail at attempt three. Reset, rerun with A, A, A and require both checks to pass. Repeat with concurrent arrivals and a disconnect to check ordering and incomplete evidence.

### 3. Make it work for parallel agents and CI

Add disposable sessions with `stubd run --post /payments=503,503,200 --env PAYMENTS_URL -- bun test`. Allocate an ephemeral port, pass the base URL to the child, preserve its exit status and clean up on exit or interruption. Support named sessions for interactive use. Never silently attach another session to an occupied port.

Expose a small stdio MCP surface for configuring routes, waiting, querying, comparing, asserting and resetting. Return concise, structured results with attempt IDs and the first mismatch. Use the same defaults and isolation as the CLI. Avoid arbitrary code execution through MCP.

**Exit test** — Run two clients concurrently with identical paths and different responses. Confirm no cross-session traffic, deterministic teardown on interruption and matching CLI and MCP verdicts. Run the README case from a real agent session without a custom helper script.

### 4. Decide whether to ship

- Compare against mockd and a small handwritten server on initial setup, retry investigation and cleanup. Measure commands, agent tool calls, output bytes, elapsed time and correctness. Record versions and hardware.
- Measure cold startup through first successful HTTP response, warm route changes, journal query latency and memory under load. Compare AOT with the ordinary compiled build using identical workloads.
- Ship only when a fresh agent can identify the changed key from actual traffic and the full workflow leaves no listener behind. Publish the comparison, including where alternatives perform better.
- Before publishing, select an OSS licence, confirm package and domain availability again, and document installation, data retention and supported platforms.

## After the first release

1. **TypeScript handlers and SDK.** Let users turn a disposable scenario into a checked-in test. Prototype `stubd serve :2222 ./handlers.ts` with explicit local execution. Evaluate reusing existing MSW handlers before creating another handler API. Keep dynamic code separate from the compiled daemon.
2. **HTTP debugging.** Explore explicit reverse proxying, selective overrides, recording and offline replay with safe fixture export. Start with applications that support a configurable upstream.
3. **More faults.** Add bandwidth limits, jitter and streaming when real scenarios demand them. Preserve the same journal guarantees.

Defer a dashboard, hosted service, transparent system-wide interception and additional protocols. Revisit each only when the HTTP workflow exposes a concrete need.
