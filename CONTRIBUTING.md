# Developing stubd

Use the exact Bun canary in .bun-version for the native checker, formatter,
linter and experimental AOT build. The dated npm package version can differ
from the runtime banner. The tested revision is 174554cc2. Full verification
also needs npm and Node with TypeScript stripping and async disposal (tested on Node 26).

- `bun install --frozen-lockfile` installs the workspace.
- `bun test` exercises the source. Use `bun test ./tests/contracts` for a fast inner loop.
- `bun run verify` checks formatting, lint, root and workspace types, runs tests,
  builds local artifacts and repeats process journeys against each artifact.
  It installs the tarball in a temporary consumer outside the checkout. npm
  may fetch dependencies. TypeScript checks the consumer declarations with
  library checking enabled. Node and Bun both execute the example.
- `bun run verify:changed --dry-run` prints the selection for uncommitted changes.
  Documentation and contract-test-only changes skip the artifact matrix.
- `bun run build:local` creates dist/stubd, dist/stubd-aot and the private
  dist/stubd.tgz. Bun also generates experimental AOT source next to declarations
  in dist/decl. Only the declarations go into the package alongside built JS.
- `bun run bench` measures a local SDK first response, 1,000 verified requests
  at concurrency ten, cleanup and process RSS. No performance threshold is set.

## Dependency direction

1. **core** owns the schema model, strict decoders and RPC contract. A requested
   port may be zero. Registered ports are branded and always positive.
2. **runtime** uses the Effect HTTP server interface. Each listener owns an
   immutable route map in a Ref. Session.layer serializes listener changes
   through a SynchronizedRef and closes a child scope per stopped port.
3. **platform-bun** and **platform-node** implement Transport and the local IPC
   adapters. Separate tsconfigs keep platform globals out of portable packages.
4. **stubd** provides scoped Effect and async disposable APIs. The CLI app
   adapts Effect CLI and MCP to a shared Effect RPC client. Clients probe the
   socket before launching a detached daemon. They never retry an ambiguous
   registration because a second port-zero request allocates another server.

Add behavior to the shared HTTP contract first. Exercise invalid input and
ownership independently, then run the process journeys. The discovery journey
executes the CLI examples returned by describe without an LLM. See AGENTS.md
for the pinned read-only Effect reference.
