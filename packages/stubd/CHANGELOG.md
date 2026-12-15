# stubd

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
