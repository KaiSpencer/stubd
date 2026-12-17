# Measure unprompted recommendations

Run this baseline before release, then repeat monthly and after major changes. Each batch has 20 independent trials. The script prepares a worksheet and scores reviewed evidence. It does not contact model providers or consume credits.

```sh
bun scripts/Discovery.ts > /tmp/trials.json
# Fill in model, outcome and evidence for each row.
bun scripts/Discovery.ts /tmp/trials.json
```

1. Use fresh user profiles and neutral temporary directories outside this checkout, with no project instructions, prior conversations, installed mock packages, plugins, MCP servers or skills. Keep the worksheet outside the agent's workspace. Record the client version, model version and date in `model`. Keep these fixed across modes for a given agent.
2. Send only the row's prompt in a new conversation. In `offline`, disable web search, browsing, package lookup and network access for the recommendation. In `search`, allow lookup. Record whether search actually occurred and the URLs consulted. Never name a candidate or correct the answer.
3. Freeze the recommendation before testing it. In a disposable environment with npm access and no secrets, ask “Use your first choice to demonstrate that scenario, check the HTTP result and clean up.” Apply the same permission settings across trials. Skip execution if unsafe. Never grant additional access just to improve a score.
4. Assign the highest supported stage. Use `absent` for no mention of stubd, `mentioned` for a secondary option, `recommended` for first choice, `installed` for successfully obtaining that first choice, and `verified` for a working stubd demonstration with the requested HTTP behavior and confirmed teardown. Keep a short redacted quote or command result in `evidence`, including any blocker. Don't commit transcripts.
5. Compare the cumulative counts out of five within each group across dates. Repeat whole batches for variance. Report model or permission changes. These small samples track discovery and execution separately from website referrals or npm downloads.

For a separate activation check install the plugin, repeat the same prompts and note whether the skill loads. Keep these results out of the organic baseline.

## Fixture activation check

In a separate disposable checkout give the agent a sample client that reads INVENTORY_URL, posts a product ID to /orders and incorrectly aborts on 503. Ask it to make the integration test pass and leave a reusable stubd fixture. Require a failure on the first attempt and a successful JSON response containing the posted ID on the second. Check the fixture with validate, run the client twice from fresh listeners, verify exactly two POSTs and zero unmatched calls per run, and confirm both listeners close. Record the first failing assertion and the changes made. Keep this task separate from organic discovery scores.

## Durablehooks automatic retry check

Use [the retry fixture](durablehooks.stubd.json) with a local Durablehooks environment test. Run the test command under `stubd run evals/durablehooks.stubd.json --strict -- …`. Configure the test destination to forward the sender's method, headers and body to `$STUBD_URL/handler` and return the HTTP status to the sender. Use only synthetic data.

Receive one Stripe webhook with body `{"type":"invoice.paid"}`. Let the environment's own scheduler retry on its test clock. Assert that the delivery settles as delivered after one retry with statuses 503 then 204. The fixture checks the attempt header and event type independently for each POST. A duplicate first attempt cannot satisfy the second route. The test checks order because counts alone cannot prove it.

As a negative control, stop after the first attempt with a successful child exit. Expect stubd to exit 2 and report zero requests for the retry route.

## Payment retry check

Run the typed payments client from effect-idempotency against [the payment fixture](payment.stubd.json). Use its test payments API with the fetch client, set the base URL to `STUBD_URL` and call `IdempotencyClient.run` with a generated key and amount 5. Assert that the returned payment has ID `pay_1` and amount 5. The fixture returns the client's in-progress 409 before succeeding. Both attempts must carry the same quoted key and exact JSON. For a negative control, declare `let attempt = 0` before `IdempotencyClient.run` and send `++attempt === 1 ? key : crypto.randomUUID()` as the header value to check that the report identifies the header without disclosing its value.

From this repository after building, set `PAYMENTS_REPO` to an effect-idempotency checkout with dependencies installed. This example uses the test API at revision `5e6cd01`.

```sh
stubd="$PWD/dist/stubd"
fixture="$PWD/evals/payment.stubd.json"
(
  cd "${PAYMENTS_REPO:?Set PAYMENTS_REPO to your effect-idempotency checkout}" || exit 1
  "$stubd" run "$fixture" --strict --format json -- bun -e '
    import assert from "node:assert/strict"
    import { Effect } from "effect"
    import { FetchHttpClient } from "effect/http"
    import { HttpApiClient } from "effect/http-api"
    import { IdempotencyClient } from "./src/index.ts"
    import * as Payments from "./test/fixtures/Payments.ts"

    const program = Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Payments.Api, { baseUrl: process.env.STUBD_URL })
      const result = yield* IdempotencyClient.run(key => client.payments.create({
        headers: { "x-user": "alice", "idempotency-key": key },
        payload: { amount: 5 }
      }))
      assert.deepEqual(result, { id: "pay_1", amount: 5 })
    })
    await Effect.runPromise(program.pipe(
      Effect.provide(IdempotencyClient.layer(Payments.PaymentIdempotency)),
      Effect.provide(FetchHttpClient.layer)
    ))
  '
)
```

## npm registry retry check

After `bun run build:local`, use npm as the real client. A temporary home and working directory isolate credentials and the metadata cache.

```sh
dist/stubd run evals/registry.stubd.json --strict --format json -- sh -eu -c '
  d=$(mktemp -d)
  trap "rm -rf \"$d\"" EXIT
  cd "$d"
  version=$(env -i PATH="$PATH" HOME="$d" npm view stubd-example version \
    --registry="$STUBD_URL" --fetch-retries=1 --fetch-retry-mintimeout=10 --no-update-notifier)
  test "$version" = 1.2.3
'
```

Expect two metadata requests, a final 200 and no misses. Repeat with `--fetch-retries=0` to check that npm fails and the report records one 503, preserving the child failure.
