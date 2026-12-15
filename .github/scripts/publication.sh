#!/usr/bin/env bash
set -euo pipefail
artifact=$1
version=$(jq -er .version packages/stubd/package.json)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || exit 1
head=$(git rev-parse HEAD)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "Checking stubd@$version from $head"
registry=https://registry.npmjs.org/stubd
download() {
  curl --silent --show-error --retry 3 --retry-all-errors --max-time 30 --retry-max-time 100 "$@"
}
status=$(download -o "$tmp/meta" -w '%{http_code}' "$registry/$version")
if [[ "$status" == 404 && "${REQUIRE_PUBLIC:-false}" == false ]]; then
  echo "::notice::stubd@$version is not public yet. Check npm approval. Scheduled verification will retry."
  echo "Pending npm publication of stubd@$version" >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi
if [[ "$status" != 200 ]]; then
  echo "Registry returned $status for stubd@$version. Check npm approval and retry verification." >&2
  exit 1
fi

url="$registry/-/stubd-$version.tgz"
integrity=$(jq -er --arg version "$version" --arg url "$url" '
  select(.name == "stubd" and .version == $version and .dist.tarball == $url) |
  .dist.integrity | select(startswith("sha512-"))' "$tmp/meta") ||
  { echo "Unexpected registry metadata for stubd@$version" >&2; exit 1; }
download --fail -o "$tmp/public.tgz" "$url"
digest() {
  openssl dgst -sha512 -binary "$1" | openssl base64 -A
}
actual="sha512-$(digest "$tmp/public.tgz")"
echo "Downloaded $actual"
[[ "$integrity" == "$actual" ]] || { echo "npm integrity mismatch, expected $integrity" >&2; exit 1; }
comparison='release artifact unavailable'
if [[ -f "$artifact" ]]; then
  expected="sha512-$(digest "$artifact")"
  [[ "$expected" == "$actual" ]] || { echo "Release artifact mismatch, expected $expected" >&2; exit 1; }
  comparison='release artifact matched'
else
  echo "::warning::No retained artifact for stubd@$version. Only npm integrity and package identity can be checked."
fi

identity() {
  jq -e --arg version "$version" --arg head "$head" '
    .name == "stubd" and .version == $version and .gitHead == $head' "$@" >/dev/null
}
tar -xOf "$tmp/public.tgz" package/package.json |
  identity ||
  { echo "Tarball identity mismatch for stubd@$version at $head" >&2; exit 1; }

example() {
  awk -v language="$1" '
    inside && $0 == "```" { closed=1; exit }
    inside { print; lines++ }
    $0 == ("```" language) { inside=1 }
    END { if (!closed || !lines) exit 1 }
  ' "$2" > "$tmp/$3" || { echo "Missing $1 example in $2" >&2; exit 1; }
}
cp examples/consumer.mts "$tmp/consumer.mts"
example ts README.md sdk.mts
example sh apps/docs/src/pages/recipes/terminal.mdx terminal.sh
example sh plugins/stubd/skills/mock-http-api/SKILL.md skill.sh
cd "$tmp"
echo '{"private":true,"type":"module"}' > package.json
npm install --ignore-scripts --no-fund --no-audit --registry=https://registry.npmjs.org ./public.tgz
identity node_modules/stubd/package.json
export PATH="$tmp/node_modules/.bin:$PATH"
test -x node_modules/.bin/stubd
stubd --version
stubd describe > /dev/null
echo 'Running Promise and Effect SDK examples'
node consumer.mts
echo 'Running README SDK example'
node sdk.mts
echo 'Running terminal recipe'
sh terminal.sh
echo 'Running mock-http-api skill'
sh skill.sh
echo "Verified stubd@$version ($head), $comparison, CLI, SDKs, README, terminal and skill passed. $actual" | tee -a "$GITHUB_STEP_SUMMARY"
