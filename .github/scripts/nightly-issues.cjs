// Runs in actions/github-script without the workspace toolchain or dependencies.
module.exports = async function report({
  github,
  context,
  attempt = Number(process.env.GITHUB_RUN_ATTEMPT),
}) {
  if (context.eventName !== "schedule") return;
  const repo = context.repo;
  const issues = github.rest.issues;
  const jobs = await github.paginate(
    "GET /repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt_number}/jobs",
    {
      ...repo,
      run_id: context.runId,
      attempt_number: attempt,
      per_page: 100,
    },
  );
  const history = await github.paginate(issues.listForRepo, {
    ...repo,
    state: "all",
    creator: "github-actions[bot]",
    per_page: 100,
    sort: "created",
    direction: "desc",
  });

  for (const job of jobs) {
    // The reporting job itself is still running. Ignore it and cancelled/skipped jobs.
    if (!["success", "failure", "timed_out"].includes(job.conclusion)) continue;
    const key = `<!-- stubd-nightly ${context.workflow} / ${job.name} -->`;
    const last = history.find(
      (issue) => !issue.pull_request && issue.body?.startsWith(key),
    );
    const previous = last?.body.match(
      /<!-- run (\d+) attempt (\d+) failures (\d+) -->/,
    );
    const run = context.runNumber;

    // Re-running an old workflow must not close a newer incident or inflate its count.
    if (
      previous &&
      (+previous[1] > run || (+previous[1] === run && +previous[2] >= attempt))
    )
      continue;
    const open = last?.state === "open";
    const link = `[Run #${run}, attempt ${attempt}](${job.html_url})`;
    if (job.conclusion === "success") {
      if (open) {
        await issues.update({
          ...repo,
          issue_number: last.number,
          state: "closed",
          state_reason: "completed",
          body:
            last.body.replace(
              previous?.[0] ?? "",
              `<!-- run ${run} attempt ${attempt} failures 0 -->`,
            ) + `\n\nRecovered in ${link}.`,
        });
      }
      continue;
    }
    const count =
      open && previous ? +previous[3] + Number(+previous[1] !== run) : 1;
    const step = job.steps?.find((item) => item.conclusion === "failure");
    const runner = /^(vitest|playwright|bun|jest) (minimum|latest)$/.exec(
      job.name,
    );
    const body = [
      key,
      `<!-- run ${run} attempt ${attempt} failures ${count} -->`,
      `**${job.name}** failed in ${context.workflow} on \`${context.sha}\`.`,
      `Latest failure — ${link}`,
      `Consecutive failing runs — ${count}`,
      step && `Failed step — ${step.name}`,
      job.conclusion === "timed_out" && "The job timed out.",
      last && !open && `Previous incident — #${last.number}`,
      runner &&
        `Reproduce after \`bun install --frozen-lockfile\` with \`bun run test:integrations ${runner[2]} ${runner[1]}\`.`,
      "The next successful scheduled check closes this issue.",
    ]
      .filter(Boolean)
      .join("\n\n");
    if (open) {
      await issues.update({ ...repo, issue_number: last.number, body });
    } else {
      const labels = ["nightly"];
      if (runner || /^(Test Node |Test latest Bun )/.test(job.name))
        labels.push("compatibility");
      await issues.create({
        ...repo,
        title: `[Nightly] ${job.name} failed`,
        body,
        labels,
      });
    }
  }
};
