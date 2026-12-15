# Checking runtime guarantees

Each directory pairs an independent Spock specification with a Bun test driver.
Spock explores the reachable states of the bounded model. The driver runs
selected schedules against stubd and checks observed state after each action.
A successful trace covers only the reported fields and the schedule exercised.

| Domain                           | What the driver observes                                                                                               | Model boundary                                                                                                                                                                           |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Session](session/session.spock) | TCP binding cleanup, publication, queued registration, owner identity and expiry                                       | One port, two generations. Timer cancellation and scope identity act as one guard. Other ports are covered in [lifecycle tests](../contracts/lifecycle.test.ts).                         |
| [Engine](engine/engine.spock)    | Scenario transition at reservation, next status, revision, delayed request completion and actual Fetch response        | One rule, one delayed reservation, repeated saves and one replacement. Matching is covered separately.                                                                                   |
| [History](history/history.spock) | Known mismatch with uncaptured query, retained count, dropped count and live body demand across cancellation and clear | One in-flight upload, one clear, one matching waiter and one overflow. The capacity mirrors the runtime limit.                                                                           |
| [RPC](rpc/rpc.spock)             | Dispatch count on a Unix socket, CLI error code and listener availability after daemon exit                            | One command. Fault injection cannot tell whether a remote mutation committed. The model explores both outcomes. A separate real daemon run observes successful registration and cleanup. |

## Running checks

Install with `bun install --frozen-lockfile`. Run commands at the repository root.

- `bun run test:formal` runs both stages included in `bun run verify`.
- `bun run formal:check` checks models and expected counterexamples.
- `bun run formal:test` checks implementation traces.
- `bun run formal:extended` adds 20 seeded engine schedules of up to 30 steps.
  Only the generated actions enter the driver. The driver reads state from stubd.

To inspect a single model and rerun its driver, use

```sh
bun run spock check --exact --no-cache tests/formal/session/session.spock --model session
bun test ./tests/formal/session
```

## Diagnosing a failure

A model with `expect = invariant(...)` deliberately breaks a guard. Its
counterexample is required for the suite to pass. Run the command above with
`--model stale_stop` to see an example. The ordinary model must pass without
an expected violation.

A trace failure prints the first divergent step and the input JSON lines.
Check the action order and observed fields against the specification. Turn
a real defect into a small contract or process regression before fixing it.
Use TestClock and Deferred to reproduce ordering. Keep generated traces out
of Git and never emit real tokens or request bodies.

## Maintaining the suite

Keep the model independent of implementation details. Describe observable
transitions, state the bounds here and add a broken variant for each invariant.
Use the same name for the directory, spec, and correct model. Add the domain
to [spock.ts](spock.ts) and collect observations with `trace`. The CLI exits
nonzero on a mismatch. Keep instrumentation in tests.

When upgrading Spock, change the exact root devDependency and lockfile
together. Run the extended suite on macOS and Linux. Check the generated
action schema and the deliberately invalid trace in [spock.test.ts](spock.test.ts)
before accepting changes to diagnostics or trace semantics.
