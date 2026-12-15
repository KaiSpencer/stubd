# ADR 4 · Distribute a generated npm package

Accepted

The workspace separates internal packages by responsibility. Consumers need
one install with a CLI and typed SDKs. Keep workspace packages private and
publish only the generated `stubd` tarball. Internal workspace imports carry
no public compatibility promise.

## Runtime choices

Expose the Promise API through `stubd` and the scoped API through
`stubd/effect`. Conditional exports select Bun or Node builds. Keep Effect
dependencies external to the SDK bundles so applications and SDKs can share
a runtime. The CLI runs in its own process and can bundle its dependencies.
The npm command runs on Node. The standalone AOT executable is a separate
build, outside the npm package.

Expose the same `async ({ api })` callback across all four runners. Vitest and
Playwright provide native fixtures. The Bun and Jest adapters register a
zero-argument callback so runners await the fixture lifecycle and cleanup.
All four use the public Promise SDK and the consuming project's runner.
Bun provides `bun:test` at runtime. Other runners are optional peers.

## Consequences

Generating the manifest and declarations gives control over the public
surface but introduces failure modes that workspace imports can hide.
Verify the packed artifact in an external consumer, including declaration
resolution, both runtimes and the installed CLI. Exercise the standalone
executable separately. Check each runner in isolation, then check that their
types coexist. The [runner suites](../../tests/integrations)
use native runner assertions to verify expected failures and diagnostics.

Stage the verified tarball without rebuilding it. Staging leaves publication
pending until a maintainer checks the artifact checksum and approves it.

See the [build](../../scripts/Build.ts), [consumer checks](../../scripts/TestArtifacts.ts),
[release workflow](../../.github/workflows/release.yml) and
[release procedure](../../CONTRIBUTING.md#releases).
