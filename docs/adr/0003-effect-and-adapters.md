# ADR 3 · Keep the rule engine portable and host policy explicit

Accepted

The standalone server and an in-process Fetch host need the same matching
semantics. They have different control over request bodies, lifetimes and
fallback. Share a scoped Effect engine and let each host adapt its decisions.

## Boundaries

- Define serializable rules, results and expected errors once with Effect
  Schema. Decode external inputs at the boundary. CLI and MCP share
  [Operations](../../apps/cli/src/Operations.ts) so they agree on validation.
  Keep defects and interruption distinct from expected failures.
- Inject platform services through layers. Keep ownership in Effect scopes
  and run programs at process and Promise SDK boundaries. Core and runtime
  stay independent of platform globals. The engine knows nothing about ports,
  sessions or RPC.
- Select the target before resolving, for example by listener or allowed
  origin. The owner keeps registration authority and supplies adapters with
  resolution only. Pass request data and optional lazy body access into the
  engine. Native streams and response construction stay with the adapter.

## Consequences

`Respond` supplies data for a native response. On `Unmatched`, the
[HTTP adapter](../../packages/runtime/src/HttpAdapter.ts) returns 404 and the
[Fetch adapter](../../packages/platform-web/src/index.ts) returns `undefined`
for the host to interpret. Only the host can authorize a fallback request.

A host that leaves the body untouched may be unable to resolve a body matcher.
The Fetch adapter propagates failures. The HTTP adapter maps body errors to
400, 408 or 413 and a closed engine to 503. Treating failures as misses
could send a real request when mocking failed.

A live waiter can inspect evidence that history must redact. Share one lazy,
bounded body read between matching, waiting and capture. Only persist evidence
allowed by the capture settings in effect when the request began. Clearing
history fences off older uploads without cancelling pending waits.

See the [dependency checks](../../tests/contracts/architecture.test.ts) and
[engine contracts](../../tests/contracts/engine.test.ts).
