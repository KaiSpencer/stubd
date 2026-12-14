#!/usr/bin/env bash
set -euo pipefail

# Each path adds work. Unknown inputs and incomplete history get the full suite.
quality=false tests=false artifacts=false docs=false audit=false workflows=false
full() {
  quality=true tests=true artifacts=true docs=true audit=true workflows=true
}
case "$GITHUB_EVENT_NAME" in
  pull_request) base=HEAD^1 ;;
  merge_group) base=${GROUP_BASE:-} ;;
  *) base= ;;
esac
files=$(mktemp)
trap 'rm -f "$files"' EXIT
if [[ -z "$base" ]] || ! git diff --no-renames --name-only -z "$base" HEAD -- > "$files" || [[ ! -s "$files" ]]; then
  full
else
  while IFS= read -r -d '' path; do
    case "$path" in
      README.md|LICENSE) artifacts=true ;;
      apps/docs/src/pages/*.mdx) docs=true artifacts=true ;;
      apps/docs/package.json) full ;;
      apps/docs/*) quality=true docs=true ;;
      .changeset/*.md|CONTRIBUTING.md|AGENTS.md|packages/stubd/CHANGELOG.md) ;;
      packages/*/package.json|apps/*/package.json|package.json|bun.lock|bunfig.toml|.bun-version) full ;;
      packages/*|apps/cli/*|tests/*|examples/*|benchmarks/*)
        quality=true tests=true artifacts=true ;;
      *) full ;;
    esac
  done < "$files"
fi

stages=()
if $quality; then
  if [[ "$GITHUB_EVENT_NAME" == merge_group ]]; then stages+=(types); else stages+=(quality); fi
elif $docs; then
  stages+=(docs)
fi
if $tests; then stages+=(tests); fi
if $artifacts; then stages+=(artifacts); fi
if $audit; then stages+=(audit); fi
echo "docs=$docs"
echo "workflows=$workflows"
json='[]'
if (( ${#stages[@]} )); then
  json=$(jq -cn --args '$ARGS.positional' "${stages[@]}")
fi
echo "stages=$json"
