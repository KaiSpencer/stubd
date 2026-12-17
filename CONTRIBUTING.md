# Developing stubd

Use the exact Bun canary in [`.bun-version`](.bun-version) for the native checker, formatter,
linter and experimental AOT build. The dated npm package version can differ
from the runtime banner. Check the suffix of `bun --revision` against
[`.bun-revision`](.bun-revision). Full verification
also needs Git, Bash, jq, tar, npm and Node with TypeScript stripping and async disposal (tested on Node 26).

- `bun install --frozen-lockfile` installs the workspace.
- `bun run doctor` checks the pins, Node features, npm, installed dependencies
  and temporary directory. It works before installation and exits nonzero
  if anything needs fixing. It does not install or update packages.
- `bun run test` runs source tests, formal checks and release fixtures. Use `bun run test:unit` for a fast inner loop.
- `bun run test:formal` checks the [Spock models](tests/formal/README.md) and
  replays runtime traces. The workspace pins the CLI. No global install is needed.
  Use `bun run formal:extended` to reproduce the nightly generated schedules.
- `bun run verify` checks formatting, lint, root and workspace types,
  runs formal checks and tests,
  builds local artifacts and repeats process journeys against each artifact.
  It installs the tarball in a temporary consumer outside the checkout. npm
  may fetch dependencies. TypeScript checks the consumer declarations with
  library checking enabled. Node and Bun both execute the example.
- Run a suite directly with `bunx vitest run tests/integrations/vitest.test.mts`
  or `bunx playwright test tests/integrations/playwright.spec.mts`. Install the
  browser once with `bunx playwright install chromium --only-shell`. For Bun use
  `bun test ./tests/integrations/bun.test.mts`. For Jest use the packed consumer
  with `bun run test:integrations pinned jest` to load the ESM build.
- `bun run test:integrations` builds the package and runs all four runners’
  recipes and integration suites outside the workspace. It downloads Chromium
  headless shell through Playwright on first use. Linux machines need Chromium
  system libraries. Each runner checks expected failures in its own suite.
  Keep the runner pins in root devDependencies and supported ranges in the SDK
  optional peers. Nightly maintenance also runs the minimum and newest compatible
  versions. Run `bun scripts/TestArtifacts.ts --integrations latest` against a fresh build.
- `bun run build:local` creates one AOT executable at `dist/stubd` and the publishable
  `dist/stubd.tgz`. Bun also generates experimental AOT source next to declarations
  in dist/decl. Only the declarations go into the package alongside built JS.
- `bun run bench` prints smoke benchmark JSON. Use `bun run bench --full`
  for the nightly workload. See [benchmark methodology](benchmarks/README.md).

## Verification and caching

Use the pinned Turbo CLI through Bun. Linked Git worktrees share Turbo's local
cache automatically. No account or token is required.

- `bun run verify --dry=json` shows task inputs, dependencies and cache status.
- `bun run verify --summarize` writes a run summary under `.turbo/runs`.
- `bun run verify --force` executes every task and refreshes the cache.
- `bun run turbo run check:types --filter=@stubd/runtime` checks one workspace.

Give each new TypeScript workspace a `check:types` script and declare its
workspace dependencies. The `transit` task in `turbo.json` has no script.
It propagates dependency changes while allowing checks to run in parallel.
Keep internal dependencies in the workspaces that import them. Adding one
to the root invalidates every task on edits to that dependency.

Source journeys follow the CLI and test workspaces, including the SDK and
shared test helpers. The docs build restores its output before the sitemap
and Markdown checks run. Formatting, lint, the root Effect check, unit tests
and release fixtures run every time. The package build embeds Git HEAD and
the consumer installs external dependencies, so both always run fresh.
Release jobs invoke these two scripts directly.

## Lint and editor checks

Use `bun run format:check`, `bun run lint:check` and `bun run typecheck` to run
the corresponding parts of verification separately. `bun run check:effect` runs
the Effect compiler alone. Keep `@effect/tsgo` compatible with the pinned
TypeScript version. The root project checks the example against the workspace
SDK. Artifact verification checks it again against the installed tarball.

Use `node_modules/.bin/effect-tsgo tsc --lsp --stdio` as the TypeScript
language server. For VS Code, run `bun run setup:editor`, select the workspace
TypeScript version and restart the language server. Repeat after reinstalling
TypeScript. This patches the local compiler in node_modules. CI uses the
wrapper directly and needs no patch.

Bun's source rules in `bunfig.toml` check execution boundaries, clocks,
Schema validation and named operations. Keep the engine import list aligned
with the browser bundle test. Prefer `Layer.provide` for layer dependencies
and `Layer.provideMerge` when the caller also needs the underlying services.
Unstable API notices are disabled because the pinned CLI and platform APIs
use them. Other Effect warnings remain visible. Effect errors fail verification.

## Continuous integration

Pull requests, merge groups and manual runs split `bun run verify` across
four parallel runners. The required `CI` check waits for all four and fails
if any job fails, is cancelled or is skipped. Reproduce the full suite with
`bun run verify` or run one group locally.

| Job | Local command |
| --- | --- |
| Static analysis and types | `bun run turbo run format:check lint:check check:effect check:types` |
| Source tests and journeys | `bun run test` |
| Package and consumer tests | `bun run turbo run test:artifacts` |
| Documentation | `bun run docs:build` |

Keep the tasks in both Verify and Maintenance aligned with the root `verify` script.
Source and packaged journey runs each allow two concurrent tests. Each can
launch multiple CLI, daemon and child processes. Keep independent invocations
in separate tests so they have separate deadlines. Keep commands that depend
on the same listener or history together.

The package job runs the SDK and integration suites in two Bun test workers,
each running up to two cases concurrently. Effect scopes own the temporary
projects and child processes. SDK cases share one installation acquired in
`beforeAll`, so an install failure is reported once. Each integration installs
its own peers. Jest finishes its standalone tests before the combined type
check adds the other runners to its install.

After `bun run build:local`, use `bun test --aot ./tests/artifacts/Sdk.ts -t 'SDK types'`
to rerun a single SDK case or `bun scripts/TestArtifacts.ts --integrations pinned jest`
to check one runner.

Jobs that exercise all consumers share
a separate download cache so a workspace-only install cannot save an incomplete
entry first. Every run still installs the current tarball into fresh directories.

The other three jobs use separate Turbo caches keyed by job, runner platform,
Bun revision and lockfile. Main pushes warm the cache by running workspace
type checks, source journeys and the checked docs build. Compatibility jobs
use fresh runners without this task cache.

Main pushes check for pending changesets and package version bumps. Release
candidates run `bun run build:local` and `bun run test:artifacts` before staging
the tested tarball. Nightly maintenance runs the dependency audit and verifies
Node 24 and the latest Bun canary separately. For each runtime, three fresh
runners split the same tasks as `bun run verify`:

| Nightly job | Local command with the matching runtime |
| --- | --- |
| Original runtime name (source journeys) | `bun run test:journeys` |
| (checks) | `bun run turbo run format:check lint:check check:effect check:types test:unit test:formal test:release check:docs` |
| (packages) | `bun run turbo run test:artifacts` |

The source journeys keep their original job names for incident tracking.
Running them separately prevents competition with the packaged CLI journeys.
The Benchmarks workflow runs the full comparison nightly.

Scheduled Maintenance and Benchmarks runs open one issue per failing job,
update it on repeated failures and close it after recovery. Pull requests,
manual dispatches and cancellations do not file issues. Keep job names stable
because the reporter uses them to identify incidents. Only the reporting job
has issue write access. Its lifecycle tests use a simulated GitHub client.

To reproduce a nightly runner job, run `bun run test:integrations latest vitest`
or substitute `minimum` and any of `playwright`, `bun` or `jest`. All eight jobs
run independently. Bun uses the pinned runtime locally and npm-distributed
stable releases for its minimum and latest compatibility jobs.

For workflow changes, run `actionlint` and `shellcheck .github/scripts/*.sh`.
Run `bun audit --audit-level=high` for the audit. When changing `.bun-version`,
update `packageManager` in `package.json` to match and record the new binary’s
revision suffix in `.bun-revision`. Run `bun run doctor` to check both pins.

CodeQL runs weekly and on PRs except prose, MDX, license, lockfile and
vendored-only edits. CodeQL and Maintenance are outside the required gate.
The hosted Renovate app needs repository access for weekly grouped updates.
Use [the Effect update procedure](scripts/UpdateEffect.md) for runtime upgrades.
Renovate groups the compiler plugin separately. Keep Bun updates manual.

## Running contracts

Keep fast tests in `tests/contracts` or `tests/e2e` and process tests in
`tests/journeys`. Run these commands from the repository root.

| Command | What it exercises |
| --- | --- |
| `bun run test:unit` | Source contracts and harness tests |
| `bun run test` | Unit suite, up to four concurrent process journeys and release fixtures |
| `bun run test:artifacts` | Check the executable and tarball from `bun run build:local` |
| `bun test ./tests/contracts` | Core, engine, lifecycle and transport checks |
| `bun test ./tests/journeys/routes.contract.test.ts -t "empty body"` | One contract against source |
| `bun run test:e2e --report parity` | Built AOT CLI and MCP, installed JavaScript and Effect APIs |
| `bun run test:e2e --via js` | One interface. Choices are `cli`, `mcp`, `js` and `effect` |
| `bun run test:e2e --no-build` | Built tests with current cached artifacts only |
| `bun run verify` | Fresh builds, source and built suites, external consumer and installed Node CLI |

The E2E script prepares artifacts and invokes `bun test` with concurrency four.
The MCP ownership journey also uses the CLI in its session. The parity report
covers shared contracts. Bun reports protocol and process tests separately.
An empty selection or missing execution fails a built run.

Write public contracts in `tests/journeys/*.contract.test.ts`. Each interface
gets a fresh Effect scope. Use `stub` to configure the listener and `http` to
observe it with real loopback requests. Use ordinary Bun assertions on results
and Effect combinators for concurrency.

```ts
import { expect } from "bun:test";
import { e2e } from "../e2e/Contract";

e2e("replaces a greeting", {
  via: "all",
  test: function* ({ stub, http }) {
    yield* stub.get("/hello", "Before");
    const replacement = yield* stub.get("/hello", "After");
    expect(replacement.action).toBe("updated");
    yield* http.get("/hello").expect(200, "After");
  },
});
```

Use `via: ["cli", "mcp"]` for a process-only contract. CLI and MCP contracts
own a daemon handle so lost replies cannot strand a listener. Dedicated
journeys exercise automatic startup, shutdown and protocol failures.
Keep matching permutations in the engine tests and HTTP policy in transport
tests. Use `stub.route("post", "/items", { json: { id: 1 } })` and
`http.request("POST", "/items")` for other methods. A contract deadline interrupts its fiber and waits for scope cleanup
before Bun's outer timeout.

The executable and packed SDK installation are cached separately under
`dist/e2e`. Test edits reuse them. npm may fetch dependencies on a cache miss.
The cache keeps the two most recent versions of each artifact and protects
active readers. Remove `dist/e2e` between runs to reclaim space.

## Architecture decision records

- [Daemon ownership and RPC failure semantics](docs/adr/0001-daemon-and-rpc.md)
- [Matcher identity and precedence](docs/adr/0002-matcher-identity.md)
- [Effect and adapter boundaries](docs/adr/0003-effect-and-adapters.md)
- [Packaging and distribution](docs/adr/0004-distribution.md)

## Dependency direction

1. **core** owns the schema model, strict decoders and RPC contract. A requested
   port may be zero. Registered ports are branded and always positive.
2. **runtime** binds one scoped engine to each standalone HTTP listener.
   Session.layer uses RcMap to share a semaphore among operations on the
   same port. Unrelated ports proceed independently. The last operation
   releases the lock entry. Waiting for ownership and binding remain interruptible.
   Publishing an acquired listener and retiring a stopped one are protected
   from interruption. A child scope owns each listener. Port zero has no stable
   key until bind completes, and ownership outlives the creating RPC.
3. **platform-bun** and **platform-node** implement Transport and the local IPC
   adapters. **platform-posix** owns detached processes and socket discovery.
   Separate tsconfigs keep platform globals out of portable packages.
4. **stubd** provides scoped Effect and async disposable APIs. The CLI app
   routes Effect CLI and MCP Toolkit through [shared operations](apps/cli/src/Operations.ts)
   that decode each command before calling the injected DaemonClient. The MCP
   boundary supplies JSON schemas and decodes inside handlers so malformed
   calls receive the same structured diagnostics as CLI requests. Clients probe the
   socket before launching a detached daemon. They never retry an ambiguous
   registration because a second port-zero request allocates another server.

Add shared behavior to a contract first. Exercise invalid input and
ownership independently, then run the process journeys. The discovery journey
executes the CLI examples returned by describe without an LLM. See AGENTS.md
for the pinned read-only Effect reference.

## Rule engine and adapters

Start with [Rule](packages/core/src/Rule.ts), [RuleData](packages/core/src/RuleData.ts),
[Engine](packages/core/src/Engine.ts)
and the [two-adapter contract](tests/contracts/engine.test.ts). The internal
`@stubd/core/engine` entry bundles for browsers without the CLI, RPC or HTTP
server. It has no public package stability commitment.

- **Build a description.** Each HTTP method helper creates a pipeable Data.Class draft.
  Rule.respond completes it with a behavior. The resulting Schema.Class
  shares the RuleData struct with the engine. Use Rule.encode for plain data
  and Rule.decode to restore an immutable, pipeable value. Neither depends on
  a running server. Check both forms of dual combinators in the installed SDK.
- **Choose a target first.** The CLI and MCP decode method, path, response
  and requested port before dispatch. The register RPC sends the port and
  normalized RuleData. Session finds or creates a listener. Both SDKs and
  the CLI build the same rule. Method, encoded path pattern and canonical request
  conditions determine identity. Priority and behavior can change in place. Static behavior stores the status, normalized headers
  and a tagged empty, text or JSON body. The same HttpResponse schema normalizes decoded
  rules and SDK inputs, freezes a private snapshot and prepares the body once.
  A future interceptor should select an engine
  by the allowed origin before matching, including scheme and effective port.
  Identical paths on different origins must remain independent.
- **Resolve in the request path.** Effect Scope owns the engine. The owner
  keeps register and gives adapters only resolve. Supply method and the encoded
  path plus query, lowercase header names and an optional lazy body reader.
  The engine pins one rule snapshot across body reads.
  It does no network I/O. The daemon receives control operations only.
- **Interpret the decision.** Respond carries data the adapter can turn into
  its native response. Unmatched conveys no permission to contact an upstream.
  The standalone [HTTP adapter](packages/runtime/src/HttpAdapter.ts) returns
  404. A selective host may continue its own request. EngineClosed is a
  failure and must never trigger forwarding. If explicit bypass rules become
  necessary, give them a distinct decision so a typo cannot enable forwarding.

The private [Fetch adapter](packages/platform-web/src/index.ts) takes a native
Request and returns a fresh Response for each match. It leaves bodies untouched
and returns undefined on a miss so the host can choose its fallback. The web
workspace alone opts into WebWorker types. Body-dependent resolution without an inspection
capability fails with BodyUnavailable. Never forward on that failure. The
standalone listener shares one bounded read between resolution, live waits
and opt-in capture. Only sanitized summaries enter history by default.

A future MSW integration can wrap resolve in a handler and let MSW retain
ownership of request interception, handler ordering and passthrough. Keep
host-specific objects, callbacks and streams in that adapter. A bridge in a
different process would need an explicit synchronization protocol for live
updates. The current test shares an engine in process and uses standard Fetch
objects. It neither depends on MSW nor implements that protocol.

## Discovery and compatibility

CLI and MCP share operation definitions in `apps/cli/src/Operations.ts`.
Keep the examples executable. The discovery contracts use Ajv to compare
the emitted JSON Schema with the Effect decoder. Header names must also be
unique ignoring case, which the runtime enforces across keys.

Run `bun run schema:fixture` after changing the public fixture schema. The contract suite checks the generated document against Effect Schema and the docs build verifies the published asset.

The v7 session socket carries fixture operations, templates, request conditions, response sequences, delays, expiry and inspection operations. A live v1, v2, v3, v4, v5 or v6 socket in a session
without a v7 daemon produces `INCOMPATIBLE_PROTOCOL` before any mutation.
Bump the socket version for incompatible RPC changes and test both registration
and stop against a legacy peer. Never replay a mutation to discover compatibility.

## Failure and time testing

Use tests/contracts/effect.ts for scoped tests with injectable layers.
Use Deferred and Fiber for lifecycle ordering and TestClock for deadlines.
Use the real process journeys for signals, IPC, recovery and installation.
STUBD_REQUEST_MS defaults to 5000 per RPC and STUBD_IDLE_MS defaults to 500
between idle checks. For waitFor, the RPC deadline also includes the requested wait. Both accept integer milliseconds from 1 through 60000.
The daemon needs two idle checks before shutdown. A failure during discovery yields SESSION_UNAVAILABLE. Once an RPC starts,
a deadline yields REQUEST_TIMEOUT and a lost reply yields OUTCOME_UNKNOWN.
Neither triggers a replay. Inspect structured diagnostics without echoing response bodies.

## Documentation

Run `bun run docs` from the checkout for the Vocs dev server. Edit pages under
`apps/docs/src/pages` and update the sidebar in `apps/docs/vocs.config.ts`.
`bun run docs:build` checks links, the sitemap and the Markdown index.
`bun run test:artifacts` type-checks and runs each plain `ts` fence as a standalone Node module
against the installed tarball. Label non-executable signatures with `ts [Signature]`.

The Vercel project uses `apps/docs` as its root, installs from the workspace
root and builds with `bun run build`. The workspace override for `toml` keeps
Vocs' transitive frontmatter parser on a patched version.

## Agent discovery

The marketplaces in `.agents/plugins` and `.claude-plugin` point to the same
[plugin](plugins/stubd/README.md). Keep the two plugin versions aligned.
Run `claude plugin validate plugins/stubd --profile directory --strict` and
`claude plugin validate .claude-plugin/marketplace.json --strict`.
Test Codex with a temporary profile from the repository root.

```sh
(
  set -eu
  export CODEX_HOME="$(mktemp -d)"
  codex plugin marketplace add "$PWD"
  codex plugin add stubd@stubd-tools
)
```

Full verification exercises the skill's shell example, the installed CLI
recipes and the Bun, Jest, Playwright and Vitest examples in temporary consumers.
The [blind evaluation](evals/README.md) measures recommendations separately.

After a release, check the published CLI supports the skill examples and
the live sitemap lists the new pages. Keep the GitHub topics aligned with
the npm keywords in `scripts/Build.ts` (add missing topics and retain
existing ones). Submit the deployed sitemap in the verified search console.
Verify installation from GitHub with `npx skills add stubd/stubd --list`.

For directory review, archive only the plugin from the release commit.

```sh
mkdir -p dist
git archive --format=zip --output=dist/stubd-plugin.zip HEAD:plugins/stubd .codex-plugin assets skills LICENSE README.md
```

Use the [OpenAI submission guide](https://developers.openai.com/plugins/deploy/submission)
for the skills-only ZIP and the [Claude directory portal](https://claude.com/changelog/claude-directory-submission-portal)
for the Claude plugin. The local MCP server remains a separate opt-in install.
A marketplace entry in this repository does not imply public directory approval.

## Releases

Run `bun run changeset` for user-facing changes. Select `stubd` and describe
the change for users. The workspace stays private. Only the generated tarball
is publishable.

On main, Changesets collects pending entries in a release PR. To prepare one
manually, run `bun run version:release` on a branch with pending changesets,
then commit the updated manifest, changelog, lockfile and consumed entries.

For automatic release PR checks, install a private GitHub App only on
`stubd/stubd` with Contents and Pull requests set to read and write.
Disable webhooks. Store the PEM as the Actions secret `CHANGESETS_PRIVATE_KEY`
and then set the Actions variable `CHANGESETS_CLIENT_ID` to the app client ID.
The version job mints a short-lived installation token. Until the client ID
is set, the built-in token keeps the PR updated and GitHub requires workflow
approval. A configured app with invalid credentials fails the job.

On main pushes, `release.yml` checks the version before installing tools.
Pending entries refresh the version PR independently. Only an unpublished
version bump builds and tests a tarball for the GitHub `npm` environment.
Configure the npm trusted publisher for `stubd/stubd`,
`release.yml`, environment `npm`, with only `createStagedPackage` permission.
Keep those settings aligned if you rename the workflow or environment.

Published versions are skipped. Stable versions use `latest` and prereleases use
`next`. To recover a missed stage, dispatch **Release stubd** on main.
Check `npm stage list stubd` first to avoid submitting a duplicate.

Wait for npm validation to finish, inspect `npm stage view <id>` and compare
the shasum with the verified workflow artifact before approving with
`npm stage approve <id>` and 2FA. Confirm the version and checksum with
`npm view stubd@<version> version dist.shasum`.
