# Process contract fixtures

Run the checks from the repository root with `bun test tests/journeys/fixtures.test.ts tests/journeys/process.test.ts`.
The full `bun run verify` also checks the same files against the compiled CLI
and installed npm executable. Ordinary runs only read the baselines.

For an intentional contract change, run locally from source with CI and
STUBD_BIN unset.

```sh
STUBD_UPDATE_FIXTURES=1 bun test tests/journeys/fixtures.test.ts tests/journeys/process.test.ts
bun fmt tests/journeys/fixtures
git diff -- tests/journeys/fixtures
bun run verify
```

Review each changed key, type, array order, constraint and diagnostic before
committing. The MCP error text contains JSON, which is parsed for comparison.
Only the allocated port (checked against the URL, list and both stop replies)
and validated RPC trace and span IDs get placeholders. The fixtures retain
rule IDs, RPC IDs, payloads, tool annotations and all schemas. Release versions
and SDK declaration reports are outside this suite.

The legacy refusal in `legacy.json` is maintained by hand. Change it only
after reviewing compatibility with every supported older socket. Probes may
connect, but registration, stop and clear must send zero bytes and leave no
current daemon. The timeout and dropped-reply tests use a local HTTP peer
on the current Unix socket and require exactly one mutation per invocation.
