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
