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
  git commit -qm fixture
}
plan() {
  local actual
  actual=$(GITHUB_EVENT_NAME="$1" GROUP_BASE="${4:-}" bash "$scripts/plan.sh")
  if ! grep -Fxq "stages=$2" <<< "$actual" || ! grep -Fxq "docs=$3" <<< "$actual"; then
    echo "Expected $1 $2 docs=$3, got $actual" >&2
    exit 1
  fi
}

manifest=packages/stubd/package.json
commit "$manifest" '{"version":"1.0.0"}'
base=$(git rev-parse HEAD)
commit CONTRIBUTING.md
plan pull_request '[]' false
commit README.md
plan pull_request '["artifacts"]' false
commit apps/docs/src/pages/nested/guide.mdx
plan pull_request '["docs","artifacts"]' true
commit packages/core/src/module.ts
plan pull_request '["quality","tests","artifacts"]' false
plan merge_group '["types","tests","artifacts"]' false HEAD^1
plan merge_group '["types","tests","artifacts"]' true "$base"
plan merge_group '["types","tests","artifacts","audit"]' true missing-base 2>/dev/null
commit bun.lock
plan pull_request '["quality","tests","artifacts","audit"]' true
commit .changeset/entry.md
plan pull_request '[]' false
plan merge_group '["types","tests","artifacts","audit"]' true HEAD~2
plan workflow_dispatch '["quality","tests","artifacts","audit"]' true
commit unknown
plan pull_request '["quality","tests","artifacts","audit"]' true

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

# Public verification must work outside the workspace without publishing anything.
export GITHUB_STEP_SUMMARY="$tmp/summary" npm_config_offline=true FIXTURE="$tmp"
cat > bin/gh <<'MOCK'
#!/bin/sh
case "$*" in
  */jobs*) printf '{"jobs":[{"name":"stage","conclusion":"%s"}]}' "${STAGE:-success}" ;;
  */workflows/release.yml/runs*)
    echo '{"workflow_runs":[]}'
    printf '{"workflow_runs":[%s]}\n' "$(gh api runs/42)" ;;
  */runs/42) echo '{"id":42,"head_sha":"abc","head_branch":"main","path":".github/workflows/release.yml","event":"push","conclusion":"success","created_at":"2025-01-01T00:00:00Z"}' ;;
  *) exit 1 ;;
esac
MOCK
[[ $(STAGE=skipped bash "$scripts/publication-runs.sh") == 'candidates=[]' ]]
[[ $(bash "$scripts/publication-runs.sh") == 'candidates=[{"id":42,"sha":"abc","overdue":true}]' ]]
export RELEASE_RUN=42
[[ $(bash "$scripts/publication-runs.sh") == 'candidates=[{"id":42,"sha":"abc","overdue":true}]' ]]
if STAGE=skipped bash "$scripts/publication-runs.sh" 2>/dev/null; then exit 1; fi

mkdir -p package examples apps/docs/src/pages/recipes plugins/stubd/skills/mock-http-api
echo '{"version":"1.2.3-rc.1"}' > "$manifest"
printf '{"name":"stubd","version":"1.2.3-rc.1","gitHead":"%s","bin":{"stubd":"cli"},"main":"index.js"}' "$(git rev-parse HEAD)" > package/package.json
cat > package/cli <<'MOCK'
#!/bin/sh
echo "$1" >> "$FIXTURE/calls"
MOCK
chmod +x package/cli
echo 'module.exports = 42' > package/index.js
tar -czf verified.tgz package
cp verified.tgz public.tgz
printf '%s\n' '```ts' 'import sdk from "stubd"; if (sdk !== 42) throw Error()' '```' > README.md
printf '%s\n' 'import { appendFileSync } from "node:fs"; appendFileSync(process.env.FIXTURE + "/calls", "consumer\n")' > examples/consumer.mts
printf '%s\n' '```sh' 'stubd terminal' '```' > apps/docs/src/pages/recipes/terminal.mdx
printf '%s\n' '```sh' 'stubd skill' '```' > plugins/stubd/skills/mock-http-api/SKILL.md
hash=$(openssl dgst -sha512 -binary public.tgz | openssl base64 -A)
echo "{\"name\":\"stubd\",\"version\":\"1.2.3-rc.1\",\"dist\":{\"integrity\":\"sha512-$hash\",\"tarball\":\"https://registry.npmjs.org/stubd/-/stubd-1.2.3-rc.1.tgz\"}}" > meta
cat > bin/curl <<'MOCK'
#!/usr/bin/env bash
set -eu
while [[ "$1" != -o ]]; do shift; done
case "${!#}" in
  https://registry.npmjs.org/stubd/1.2.3-rc.1) cp meta "$2"; echo "${STATUS:-200}" ;;
  https://registry.npmjs.org/stubd/-/stubd-1.2.3-rc.1.tgz) cp public.tgz "$2" ;;
  *) exit 1 ;;
esac
MOCK
publication() {
  bash "$scripts/publication.sh" "$tmp/verified.tgz" > log 2>&1
}
reject() {
  if publication; then exit 1; fi
  grep -Fq "$1" log
}
STATUS=404 publication
grep -q Pending summary
STATUS=404 REQUIRE_PUBLIC=true reject 'Registry returned 404'
STATUS=503 reject 'Registry returned 503'
echo bad > verified.tgz
reject 'Release artifact mismatch'
cp verified.tgz bad
cp public.tgz verified.tgz
cp bad public.tgz
reject 'npm integrity mismatch'
[[ ! -e calls ]]
cp verified.tgz public.tgz
git commit --allow-empty -qm "wrong revision"
reject 'Tarball identity mismatch'
git checkout -q HEAD^
[[ ! -e calls ]]
publication || { cat log; exit 1; }
grep -q 'release artifact matched' summary
[[ $(cat calls) == $'--version\ndescribe\nconsumer\nterminal\nskill' ]]
rm verified.tgz
publication
grep -q 'release artifact unavailable' summary
echo 'exit 1' > plugins/stubd/skills/mock-http-api/SKILL.md
reject 'Missing sh example'
