#!/usr/bin/env bash
set -euo pipefail
scripts=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q
git config user.name CI
git config user.email ci@example.invalid
manifest=packages/stubd/package.json
mkdir -p packages/stubd .changeset bin
echo '{"version":"1.0.0"}' > "$manifest"
git add "$manifest"
git commit --no-gpg-sign -qm fixture
base=$(git rev-parse HEAD)
touch .changeset/entry.md

# Never access the registry or repository APIs from fixtures.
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
