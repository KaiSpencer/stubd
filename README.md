# stubd

**The other side of curl.**

Give a local HTTP endpoint a response, point your app at it, then see exactly what your app sent. Designed for developers and coding agents working from the terminal.

**Planning stage.** These commands illustrate the proposed interface. There is no release to install yet.

## Did the client retry the same payment?

Make the first two requests fail and the third succeed.

```sh
stubd post :2222/payments --sequence 503,503,200
```

Run your app with its payments base URL set to `http://127.0.0.1:2222`. Then inspect the attempts.

```sh
stubd wait post :2222/payments --count 3 --timeout 10s
stubd requests :2222/payments
stubd assert post :2222/payments --count 3 --same-header Idempotency-Key
```

If the client accidentally creates a new key on the last retry, the assertion should explain what changed without printing the keys.

```text
FAIL  Idempotency-Key changed on attempt 3

  #1    +0ms      POST /payments    503    key A
  #2    +1004ms   POST /payments    503    key A
  #3    +3012ms   POST /payments    200    key B
```

Inspect the difference, then stop the listener.

```sh
stubd diff 1 3
stubd stop :2222
```

[Read the v0.1 plan](PLAN.md) for the CLI, MCP interface, TypeScript handlers and release criteria.
