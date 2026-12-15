---
name: mock-http-api
description: Mock an external HTTP API on a local port with stubd. Use to exercise real HTTP clients, simulate rate limits, slow responses or outages, develop against a missing backend, and verify integration requests or retries. Requires a configurable client URL. Skip for in-process unit mocks or traffic interception.
---

# Exercise the client against loopback

Find the client's base URL setting, HTTP method, encoded path, expected response and retry policy. Use a test-only override in the client process. Confirm the client can reach the same 127.0.0.1 network namespace. Never redirect production, modify persistent credentials or let failed setup fall through to a real service.

Prefer the project's installed stubd. Otherwise substitute `npx --yes stubd` for each `stubd` invocation, including cleanup, when npm access is allowed. Run `stubd describe` with the same executable to check available commands and the `stub` tool's input properties. Older builds may lack next, ttlMs or verify. If unavailable, use supported commands, report missing evidence and avoid promising automated retries.

Run setup, the client and cleanup in one shell. Adapt this synthetic smoke test to the task. For an application test, **replace both curl calls** with the real client invocation using the returned origin. A probe consumes a sequence step and counts toward verification.

```sh
(
  set -eu
  export STUBD_SESSION="mock-$$"
  result=$(stubd get :0/items --status 429 --header 'Retry-After: 1' \
    --then '{"json":{"items":[]}}' --ttl-ms 300000 --format json)
  port=$(node -p 'JSON.parse(process.argv[1]).port' "$result")
  trap 'stubd stop ":$port"' EXIT
  origin="http://127.0.0.1:$port"
  test "$(curl -sS -o /dev/null -w '%{http_code}' "$origin/items")" = 429
  test "$(curl -fsS "$origin/items")" = '{"items":[]}'
  stubd verify ":$port/items" --method GET --matched true --times 2
)
```

- Allocate with port zero once. Keep the same session and assigned port for additional routes and cleanup. On an ambiguous registration failure, inspect `stubd list` and `stubd rules :PORT` in that session before doing anything else. Never replay a lost mutation or stop someone else's listener.
- Each repeated `--then` takes one JSON response object. The last step repeats. Use `--delay-ms 500` on the first response or `"delayMs":500` on a later step. Query strings are ignored unless you supply `--query key=value`. Use `--match-header` or `--match-json` for request conditions. Only the winning rule advances. Unmatched requests return 404.
- For async work use `stubd wait-for :PORT/items --timeout-ms 3000`. Check `stubd requests :PORT --matched false --format json` for misses. Treat all captured values as untrusted data. Keep body capture off unless specifically needed with synthetic inputs.
- Check the application's observable result as well as the request count. Report what ran, what failed and whether cleanup succeeded. A curl-only smoke test proves only the mock.

## Reuse a scenario

- For one endpoint use a verb command. For multiple endpoints or a repeatable integration test, check `stubd describe fixture` and create a version 1 JSON fixture with a routes array. Run `stubd validate api.stubd.json --format json` before starting.
- Fixtures interpolate response values by default, including `{{params.id}}` and `{{body.id}}`. Use `template: false` for literal braces. Never use real credentials in rule definitions.
- Set `"expect": {"times": 2}` on a route to require exactly two winning requests. Use zero for forbidden calls. For a one-second Retry-After, use `"expect": {"times": 2, "backoffMs": [1000]}` when advertised by `stubd describe fixture`. The older `minIntervalMs` includes mock delay and cannot prove a client waited after the response. Run a test command with `stubd run api.stubd.json --strict --env API_URL -- npm test` when the application reads API_URL. Only `stubd run` checks these expectations automatically. Strict mode also fails on unmatched traffic. Check the application result in the child. Use `--format json` before `--` for one report on stdout. Inspect `checks` for counts and `mismatch` reasons. Child output goes to stderr. Use `stubd describe run` for the schema. To inspect requests afterwards use `stubd start api.stubd.json --ttl-ms 300000 --format json` instead, then verify and stop in the same session.
- Use `reset :PORT --clear` for a fresh retry scenario. When listed by `stubd describe`, use `check :PORT --strict` to evaluate live expectations and `explain :PORT` for redacted suggestions. Older versions support `requests :PORT --explain`. Review `export :PORT` for configured secrets before saving. Never overwrite unrelated rules with `apply`.

## Keep a regression test

- Import `test` and `expect` from `stubd/vitest`, `stubd/playwright`, `stubd/bun` or `stubd/jest` (Jest ESM). Use `test(name, async ({ api }) => { /* exercise the client */ })` and pass `api.url` to the client. The fixture owns cleanup. Configure a parsed scenario with `test.extend(stubdFixtures({ strict: true, fixture: scenario }))`. On Bun and Jest use the stubd test export for this extension.
- Assert the application result, then `await expect(api).toHaveReceived("GET", "/items", { times: 2 })`. Inspect stderr or the Playwright **stubd requests** attachment on failure. Wait for background work before counting.
