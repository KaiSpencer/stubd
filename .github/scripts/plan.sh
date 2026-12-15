#!/usr/bin/env bash
set -euo pipefail

# Each path adds work. Unknown inputs and incomplete history get the full suite.
quality=false tests=false artifacts=false docs=false audit=false workflows=false
full() {
  quality=true tests=true artifacts=true docs=true audit=true workflows=true
}
event=${GITHUB_EVENT_NAME:-}
if [[ ${1:-} == --local ]]; then event=local; fi
explain() {
  if [[ "$event" == local ]]; then printf '%q -> %s\n' "$1" "$2" >&2; fi
}

diff_paths() {
  git diff --no-renames --name-only -z "$@" --
}
changes() {
  case "$event" in
    pull_request) diff_paths HEAD^1 HEAD ;;
    merge_group) [[ -n ${GROUP_BASE:-} ]] && diff_paths "$GROUP_BASE" HEAD ;;
    local)
      # Keep committed changes even if a local edit reverses them.
      if (( $# > 1 )); then
        local base
        base=$(git rev-parse --verify --end-of-options "$2^{commit}") || return 1
        diff_paths "$base...HEAD" || return 1
      fi
      diff_paths --cached HEAD || return 1
      diff_paths || return 1
      git ls-files --others --exclude-standard -z ;;
    *) return 1 ;;
  esac
}

files=$(mktemp)
trap 'rm -f "$files"' EXIT
if ! changes "$@" > "$files"; then
  explain fallback "unavailable history or diff, full suite"
  full
elif [[ ! -s "$files" ]]; then
  explain fallback "empty diff, full suite"
  full
else
  while IFS= read -r -d '' path; do
    case "$path" in
      README.md|LICENSE) artifacts=true; reason=artifacts ;;
      apps/docs/src/pages/*.mdx) docs=true artifacts=true; reason="docs artifacts" ;;
      apps/docs/package.json) full; reason="full suite" ;;
      apps/docs/*) quality=true docs=true; reason="quality docs" ;;
      .changeset/*.md|CONTRIBUTING.md|AGENTS.md|packages/stubd/CHANGELOG.md) reason="no checks" ;;
      packages/*/package.json|apps/*/package.json|package.json|bun.lock|bunfig.toml|.bun-version)
        full; reason="full suite" ;;
      packages/*|apps/cli/*|tests/*|examples/*|benchmarks/*)
        quality=true tests=true artifacts=true; reason="quality tests artifacts" ;;
      *) full; reason="unknown path, full suite" ;;
    esac
    explain "$path" "$reason"
  done < "$files"
fi

stages=()
if $quality; then
  if [[ "$event" == merge_group ]]; then stages+=(types); else stages+=(quality); fi
fi
if $docs && { ! $quality || [[ "$event" == local ]]; }; then
  stages+=(docs)
fi
if $tests; then stages+=(tests); fi
if $artifacts; then stages+=(artifacts); fi
if $audit; then stages+=(audit); fi
if [[ "$event" == local ]]; then
  # Emit one check per line without requiring jq. CI folds docs into quality.
  if (( ${#stages[@]} )); then printf '%s\n' "${stages[@]}"; fi
  if $workflows; then echo workflows; fi
  exit 0
fi
echo "docs=$docs"
echo "workflows=$workflows"
json='[]'
if (( ${#stages[@]} )); then
  json=$(jq -cn --args '$ARGS.positional' "${stages[@]}")
fi
echo "stages=$json"
