# ADR 1 · Give the daemon session ownership of listeners

Accepted

CLI and MCP calls can end while their HTTP listeners are still serving requests.
The daemon session owns each listener until stop, expiry or session shutdown.
An RPC owns only its operation. Losing the reply cannot roll back a registration.

## Ownership

Serialize registration and retirement per bound port so unrelated ports can
progress independently. A request for port zero has no stable key until bind
returns. Publish the listener under the assigned port, after any previous owner
has retired. An old expiry timer must never close a replacement.

Waiting for a permit and binding remain interruptible. Clean up an abandoned
acquisition. Protect publication and retirement from interruption so the session
cannot lose track of a live listener or expose one halfway through shutdown.

## Failure semantics

Discover compatibility before sending a mutation. An unavailable session
(`SESSION_UNAVAILABLE`) or incompatible peer (`INCOMPATIBLE_PROTOCOL`) stops
the call before dispatch. Once the RPC starts, preserve explicit rejections.
A deadline (`REQUEST_TIMEOUT`) or lost reply (`OUTCOME_UNKNOWN`) leaves the
server-side outcome uncertain.

Never replay an ambiguous call. Repeating a port-zero registration could create
a second listener. This leaves callers responsible for inspecting session state
before deciding what to do next.

See [Session](../../packages/runtime/src/Session.ts) and
[DaemonClient](../../apps/cli/src/DaemonClient.ts). The
[lifecycle contracts](../../tests/contracts/lifecycle.test.ts) cover interruption,
and [process journeys](../../tests/journeys/process.test.ts) exercise lost replies
and incompatible peers.
