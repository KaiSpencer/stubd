const { test } = require("node:test");
const assert = require("node:assert/strict");
const report = require("./nightly-issues.cjs");

test("scheduled jobs track separate incidents, retries and recovery", async () => {
  const history = [];
  const issues = {
    listForRepo: "issues",
    create(input) {
      history.unshift({ ...input, number: history.length + 1, state: "open" });
    },
    update(input) {
      Object.assign(
        history.find((item) => item.number === input.issue_number),
        input,
      );
    },
  };
  const run = (runNumber, conclusion, attempt = 1, name = "vitest latest") =>
    report({
      context: { eventName: "schedule", workflow: "Maintenance", runNumber },
      attempt,
      github: {
        rest: { issues },
        paginate: (route) =>
          route === "issues"
            ? history
            : [
                { name, conclusion, html_url: "https://example.com/job" },
                { name: "report", conclusion: null },
              ],
      },
    });
  await run(1, "failure");
  await run(1, "failure", 2);
  await run(2, "failure");
  assert.equal(history.length, 1);
  assert.match(history[0].body, /Consecutive failing runs — 2/);
  assert.match(history[0].body, /test:integrations latest vitest/);
  await run(3, "cancelled");
  await run(1, "success", 3);
  assert.equal(history[0].state, "open");
  await run(4, "success");
  assert.equal(history[0].state, "closed");
  assert.match(history[0].body, /Recovered/);
  await run(5, "timed_out");
  assert.match(history[0].body, /Previous incident — #1/);
  await run(5, "failure", 1, "playwright minimum");
  assert.equal(history.length, 3);
  assert.deepEqual(history[0].labels, ["nightly", "compatibility"]);
});

test("pull requests and manual dispatches never access the issues API", async () => {
  for (const eventName of ["pull_request", "workflow_dispatch"])
    await report({ context: { eventName } });
});
