#!/usr/bin/env bash
set -euo pipefail
scripts=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q
git config user.name CI
git config user.email ci@example.invalid
commit() {
  mkdir -p "$(dirname "$1")"
  echo "${2:-change}" >> "$1"
  git add -- "$1"
  git commit --no-gpg-sign -qm fixture
}

manifest=packages/stubd/package.json
commit "$manifest" '{"version":"1.0.0"}'
base=$(git rev-parse HEAD)
commit .changeset/entry.md

# Never access the registry or repository APIs from fixtures.
mkdir bin
cat > bin/curl <<'MOCK'
#!/bin/sh
echo "${STATUS:?}"
MOCK
printf '%s\n' '#!/bin/sh' 'echo "{\"version\":\"1.0.0\"}"' > bin/gh
chmod +x bin/*
export PATH="$tmp/bin:$PATH" GITHUB_REPOSITORY=fixture/repo
release() {
  local actual
  actual=$(BEFORE="$1" STATUS="$2" bash "$scripts/release.sh")
  [[ "$actual" == "$3" ]]
}
release "$base" '' 'pending=true'
mv .changeset/entry.md .changeset/README.md
release "$base" '' ''
echo '{"version":"1.0.1"}' > "$manifest"
release "$base" 404 'release=true'
release unavailable 404 'release=true'
release "$base" 200 ''
release '' 404 'release=true'
if STATUS=503 BEFORE='' bash "$scripts/release.sh" 2>/dev/null; then exit 1; fi
