#!/usr/bin/env bash
set -euo pipefail

# Refresh from the whole pending set, even if this push only changed code.
for file in .changeset/*.md; do
  if [[ -f "$file" && "$file" != .changeset/README.md ]]; then
    echo 'pending=true'
    break
  fi
done

manifest=packages/stubd/package.json
version=$(jq -er .version "$manifest")
if [[ -n "${BEFORE:-}" ]]; then
  if git cat-file -e "$BEFORE:$manifest" 2>/dev/null; then
    old=$(git show "$BEFORE:$manifest" | jq -er .version)
  else
    # A multi-commit push can extend beyond the shallow checkout.
    old=$(gh api "repos/$GITHUB_REPOSITORY/contents/$manifest?ref=$BEFORE" \
      -H 'Accept: application/vnd.github.raw+json' | jq -er .version)
  fi
  if [[ "$version" == "$old" ]]; then exit 0; fi
fi

code=$(curl -sS --retry 3 --max-time 20 -o /dev/null -w '%{http_code}' "https://registry.npmjs.org/stubd/$version")
case "$code" in
  200) exit 0 ;;
  404) echo 'release=true' ;;
  *) echo "Registry returned $code" >&2; exit 1 ;;
esac
