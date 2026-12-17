# stubd

## 0.5.0

### Minor Changes

- f1489bf: Check that retries preserve generated headers and JSON bodies with fixture expectations `sameHeaders` and `sameJson`. Run and live check reports identify the first failing attempt without exposing request values.

## 0.4.0

### Minor Changes

- 8b0277c: Check the minimum time between consecutive matches of a fixture route with `expect.minIntervalMs` in `stubd run`. Text and JSON reports show the shortest observed interval.
- 3c9b344: Simulate dropped connections, resets, chunked responses and SSE. Use scenario states, ordered fixture checks, retry limits and response-relative backoff. Import OpenAPI 3 JSON examples, lint fixtures and explain mismatches through the CLI and MCP. History filters can now rule out known mismatches even with incomplete capture.
  
  This release uses daemon protocol v7. Stop existing listeners with the previous CLI or use a new session.

## 0.3.0

### Minor Changes

- 12d670b: Add per-test mock servers, reusable scenarios, request matchers, strict unmatched request checks and failure diagnostics. Import `test` and `expect` from `stubd/vitest`, `stubd/playwright`, `stubd/bun` or `stubd/jest` and use the same `async ({ api })` callback in each.
- 440b55d: Check exact request counts with `expect.times` on fixture routes. Use `stubd run --strict` to fail on unmatched traffic. Failed checks turn a successful command into exit 2 and preserve an existing command failure.
  
  Use `--format json` to collect a verification report on stdout with child logs on stderr. Inspect field-level mismatch reasons and discover the report schema with `stubd describe run`. The fixture schema now includes field descriptions and examples for editors.

## 0.2.0

### Minor Changes

- a05c428: Load, validate, reload and export versioned JSON fixtures. Use request values in response templates, manage named rules and reset sequences across the CLI, MCP and both SDKs. Run a command with an isolated mock using `stubd run`. Author fixtures with `stubd/fixture` and use the bundled `stubd/schema.json` for editor support.
  
  The daemon protocol is now v6. Stop old listeners using the previous CLI or choose a fresh session before upgrading.

### Patch Changes

- 29290b7: Report the published package version in `stubd --version`, `stubd describe` and MCP initialization.

## 0.1.0

### Minor Changes

- a916f17: Simulate retries with response sequences and per-response delays in the CLI, MCP and both SDKs. Give temporary CLI and MCP listeners a fixed lifetime with port zero. Add a portable mock-http-api skill, Claude Code and Codex plugins and tested recipes for local HTTP integration tests.
- 04851bd: Inspect matched and unmatched requests, verify exact counts, wait for traffic and clear history from the CLI, MCP and both SDKs. List session listeners and active rules. Request body capture is opt-in.
  
  Stop older daemons with the previous CLI or choose a new session before using the v5 protocol.
- 55caacd: Match path parameters, query pairs, headers and partial or exact JSON across the CLI, MCP and both SDKs. Set priority, explain rejected conditions and verify the winning rule by ID without recording request bodies.
  
  Whole path segments such as `:id` now match one nonempty segment. Use `%3A` on both sides for a literal leading colon. Stop previous listeners with the older CLI or choose a fresh session before using the v5 daemon.
- Mock GET, POST, PUT, PATCH, DELETE, HEAD and OPTIONS with JSON, text or empty responses, custom status codes and headers. Use the CLI, the new MCP `stub` tool, or either SDK. Existing text GET calls still work.
  
  Regenerate saved rules from earlier builds. If a session reports `INCOMPATIBLE_PROTOCOL`, stop its listeners with the previous CLI or choose a new session.

### Patch Changes

- 55d8a2e: Speed up npm CLI startup by bundling its runtime dependencies. The SDK continues to use the installed Effect packages.
