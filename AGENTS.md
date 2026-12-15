# Working on stubd

Read [the pinned Effect guide](repos/effect/LLMS.md) before writing Effect code.
Use [Schema examples](repos/effect/packages/effect/SCHEMA.md), library source
and tests in repos/effect as a read-only reference. Import installed packages.
Never edit, format, test or build the vendored tree as part of stubd.

The squashed subtree matches effect@4.2.1. When upgrading, align the workspace
catalog and refresh from the matching tag with
`git subtree pull --prefix=repos/effect https://github.com/Effect-TS/effect.git effect@VERSION --squash`.

Keep runtime and core platform independent. Define validation, results and
errors once with Effect Schema. Keep runPromise at process and Promise SDK
boundaries. Exercise real HTTP via tests/contracts and process boundaries via
tests/journeys. Run `bun run verify` before handing back changes.

## Effect conventions

- Prefer named Effect.fn for service operations and fnUntraced on hot paths.
  Use Effect.gen for inline programs. Use Context.Service and Layer for injected
  behavior, Config for settings and the platform runMain at process entry.
- Decode whole external inputs with Schema. Brand validated values at boundaries.
  Model results with TaggedStruct and expected failures with TaggedError.
  Keep defects and interruption separate from recoverable errors.
- Check emitted JSON Schema against decoding. Effect 4.2.1 omits regular
  expressions by default. Keep field diagnostics free of supplied values.
- Preserve interruption while waiting for a permit or binding. Mask the
  transition that commits ownership or retires a scope. Never replay an RPC
  after an ambiguous timeout or a lost reply. Serialize changes per bound port.
- Route CLI and MCP commands through Operations. Keep rule data serializable
  and separate matcher identity, behavior and adapter decisions.
- Test timing with TestClock and ordering with Deferred. Include cancellation
  during acquisition and finalization. Use Bun tests and the scoped testEffect
  helper. Verify discovery, errors and cleanup through real process journeys.

## Adapter boundaries

Keep @stubd/core/engine independent of transports, RPC, ports and sessions.
Use Data.Class drafts and Schema.Class rules with the shared RuleData schema.
Keep native Fetch bodies and host policies in the adapter. Check the installed
SDK declarations for both Promise and Effect usage.
Select the target before calling resolve. The host decides what to do with
Unmatched. An engine failure must never authorize a network request.
See CONTRIBUTING.md and tests/contracts/engine.test.ts before adding adapters.

## Formal verification

Read [the model guide](tests/formal/README.md) when changing session ownership,
sequence reservation, history or RPC dispatch. Run `bun run test:formal`.
Update the specification for intentional behavior changes. Preserve invariants
when refactoring and add an expected counterexample for each new safety property.
Reproduce implementation failures in deterministic contract or journey tests.
