#!/usr/bin/env bash
set -euo pipefail
api="repos/$GITHUB_REPOSITORY/actions"
if [[ -n "${RELEASE_RUN:-}" ]]; then
  [[ "$RELEASE_RUN" =~ ^[1-9][0-9]*$ ]] || { echo 'Expected a numeric release run ID' >&2; exit 1; }
  runs=$(gh api "$api/runs/$RELEASE_RUN" | jq -c '[.]')
else
  since=$(jq -nr 'now - 14 * 86400 | strftime("%Y-%m-%d")')
  runs=$(gh api --paginate "$api/workflows/release.yml/runs?branch=main&status=success&created=%3E%3D$since&per_page=100" |
    jq -sc '[.[].workflow_runs[]]')
fi

# Release also runs on ordinary pushes and Changesets PR updates.
releases=$(jq -c '.[] | select(.path == ".github/workflows/release.yml" and .head_branch == "main"
  and .conclusion == "success" and (.event == "push" or .event == "workflow_dispatch")) |
  {id, sha: .head_sha, overdue: (now - (.created_at | fromdateiso8601) >= 7 * 86400)}' <<< "$runs")
candidates='[]'
while read -r release; do
  [[ -n "$release" ]] || continue
  id=$(jq -er .id <<< "$release")
  jobs=$(gh api "$api/runs/$id/jobs?filter=all&per_page=100")
  if jq -e 'any(.jobs[]; .name == "stage" and .conclusion == "success")' <<< "$jobs" >/dev/null; then
    candidates=$(jq -c --argjson release "$release" '. + [$release]' <<< "$candidates")
  fi
done <<< "$releases"
if [[ -n "${RELEASE_RUN:-}" && "$candidates" == '[]' ]]; then
  echo "Run $RELEASE_RUN did not successfully stage stubd from main" >&2
  exit 1
fi
echo "candidates=$candidates"
