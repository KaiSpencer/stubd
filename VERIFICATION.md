# Local verification

Tested on Apple M3 Pro, macOS arm64, Bun 1.4.6-canary.1 (7624a7ea1), Effect 4.2.1. The tests start real local listeners and subprocesses. No hosted API, publication or deployment is involved.

## Reproduce

```sh
bun install --frozen-lockfile
bun run verify
STUBD_BIN=dist/stubd-aot bun test --rerun-each 3
bun run bench
```

Strict type checking passed. All 15 tests passed in each of source, compiled and AOT modes. The additional three AOT passes completed with 45 successes and no failures. The two journal-level checks always import TypeScript directly. The remaining 13 tests drive the selected entry point from a temporary working directory.

## What the tests establish

- [HTTP tests](test/http.test.ts) exercise retry sequences, redaction, comparison and reset, races at startup, replacement during a delay, stale socket recovery, occupied ports and idle shutdown. A raw TCP client starts a partial upload before the second request and disconnects. Another closes during a response delay. The tests also cover unmatched paths, forced disconnects, timeout and a 1,024-request burst against the 1,000-entry journal.
- [Client tests](test/clients.test.ts) exchange JSON-RPC with the actual MCP subprocess, compare its verdict with the CLI and reject out-of-schema input. Two disposable children run concurrently. Separate cases check child exit status, termination, inherited journal access, reset during a wait, fingerprint retention and eviction.
- I also ran the README with curl against the ordinary executable. Both sequences returned 503, 503, 200. Keys A, A, B failed at attempt 3 with exit 1. After reset, A, A, A passed with exit 0.

## Local timings

The [benchmark](scripts/bench.ts) runs 11 fresh sessions per build in sequence. Times include spawning the CLI. First response includes daemon startup and consuming a two-byte loopback response. Replacement and query each use another CLI process against that daemon. The journal holds one request at query time.

| Build | File bytes | First response, median | Replace, median | Query, median |
| --- | ---: | ---: | ---: | ---: |
| Bun compile | 140,169,314 | 65.4 ms | 28.0 ms | 27.7 ms |
| Bun compile with AOT | 77,291,618 | 30.6 ms | 12.0 ms | 12.0 ms |

Treat these as a local smoke benchmark. The runs share OS caches and the build order is fixed. They do not measure sustained throughput or memory. No Linux runtime, external agent harness, competitor benchmark or release packaging was verified. Linux verification remains open because the local Docker daemon was unavailable.
