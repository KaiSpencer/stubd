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
- `bun run build:local` creates one AOT executable at `dist/stubd` and the private
  dist/stubd.tgz. Bun also generates experimental AOT source next to declarations
  in dist/decl. Only the declarations go into the package alongside built JS.
- `bun run bench` measures a local SDK first response, 1,000 verified requests
  at concurrency ten, cleanup and process RSS. No performance threshold is set.

## Dependency direction

1. **core** owns the schema model, strict decoders and RPC contract. A requested
   port may be zero. Registered ports are branded and always positive.
2. **runtime** uses the Effect HTTP server interface. Each listener owns an
   immutable route map in a Ref. Session.layer serializes listener changes
   with one semaphore. Waiting for ownership and binding remain interruptible.
   Publishing an acquired listener and retiring a stopped one are protected
   from interruption. A child scope owns each listener. Port zero has no stable
   key until bind completes, and ownership outlives the creating RPC.
3. **platform-bun** and **platform-node** implement Transport and the local IPC
   adapters. **platform-posix** owns detached processes and socket discovery.
   Separate tsconfigs keep platform globals out of portable packages.
4. **stubd** provides scoped Effect and async disposable APIs. The CLI app
   adapts Effect CLI and MCP Toolkit to the DaemonClient service. The MCP
   boundary supplies JSON schemas and decodes inside handlers so malformed
   calls receive the same structured diagnostics as CLI requests. Clients probe the
   socket before launching a detached daemon. They never retry an ambiguous
   registration because a second port-zero request allocates another server.

Add behavior to the shared HTTP contract first. Exercise invalid input and
ownership independently, then run the process journeys. The discovery journey
executes the CLI examples returned by describe without an LLM. See AGENTS.md
for the pinned read-only Effect reference.

## Failure and time testing

Use tests/contracts/effect.ts for scoped tests with injectable layers.
Use Deferred and Fiber for lifecycle ordering and TestClock for deadlines.
Use the real process journeys for signals, IPC, recovery and installation.
STUBD_REQUEST_MS defaults to 5000 per RPC and STUBD_IDLE_MS defaults to 500
between idle checks. Both accept integer milliseconds from 1 through 60000.
The daemon needs two idle checks before shutdown. A timeout never replays a
command. Inspect structured diagnostics without echoing response bodies.
