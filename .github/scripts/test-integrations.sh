#!/usr/bin/env bash
set -euo pipefail
root=$PWD
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
channel=${1:-pinned}
case ${2:-} in
  ""|vitest|playwright) ;;
  *) echo "Unknown runner: $2" >&2; exit 2 ;;
esac

version() {
  case "$channel" in
    pinned) jq -er --arg name "$1" '.devDependencies[$name]' "$root/package.json" ;;
    minimum) jq -er --arg name "$1" '.peerDependencies[$name] | ltrimstr("^")' "$root/packages/stubd/package.json" ;;
    latest) jq -er --arg name "$1" '.peerDependencies[$name]' "$root/packages/stubd/package.json" ;;
    *) exit 2 ;;
  esac
}

install() {
  local flags=(--ignore-scripts)
  if [[ $channel != latest ]]; then flags+=(--prefer-offline); fi
  npm install "${flags[@]}" --no-fund --no-audit "$@"
}

typecheck() {
  "$root/node_modules/.bin/tsc" --ignoreConfig --noEmit --strict --types node --target esnext --module nodenext "$@"
}

# These suites deliberately contain failing tests. Verify each reason, not just exit 1.
failures() {
  jq -e '
    (.["count failure"] | contains("Expected GET /missing exactly 2 times, received 0.")) and
    (.["strict failure"] | contains("unmatched requests exactly 0 times, received 1")) and
    (.["original failure"] | contains("original problem")) and
    (.overflow | contains("History has dropped 1 requests"))
  ' failures.json
}

for runner in vitest playwright; do
  if [[ -n ${2:-} && $runner != "$2" ]]; then continue; fi
  mkdir "$tmp/$runner"
  cd "$tmp/$runner"
  echo '{"private":true,"type":"module"}' > package.json
  peer=vitest
  other=@playwright/test
  file=orders.test.mjs
  suite=integration.test.mts
  command=run
  if [[ $runner == playwright ]]; then
    peer=@playwright/test
    other=vitest
    file=stock.spec.mjs
    suite=integration.spec.mts
    command="test"
  fi
  echo "Testing $peer ($channel)"
  install "$root/dist/stubd.tgz" @types/node@24 "$peer@$(version "$peer")"
  test ! -e "node_modules/$other/package.json"
  cp "$root/tests/integrations/$runner.mts" "$suite"
  typecheck "$suite"
  bin="node_modules/.bin/$runner"
  "$bin" --version
  if [[ $runner == playwright ]]; then
    "$bin" install chromium --only-shell
  fi
  awk '/^```js$/{inside=1;next} /^```$/{if(inside) exit} inside' "$root/apps/docs/src/pages/recipes/$runner.mdx" > "$file"
  test -s "$file"
  "$bin" "$command" "$file"

  status=0
  trap 'tail -80 runner.log >&2; if [[ -s report.json ]]; then head -c 4000 report.json >&2; fi' ERR
  if [[ $runner == vitest ]]; then
    "$bin" run "$suite" --reporter=default --reporter=json --outputFile.json=report.json > runner.log 2>&1 || status=$?
    grep -q 'POST → 404 unmatched' runner.log
    jq -e '.numFailedTests == 4 and .numPassedTests == 4 and .numPendingTests == 1' report.json
    jq '[.testResults[].assertionResults[] | select(.status=="failed") | {key:.title,value:.failureMessages[0]}] | from_entries' report.json > failures.json
  else
    "$bin" test "$suite" --fully-parallel --workers=2 --reporter=json > report.json 2> runner.log || status=$?
    jq -e '.stats | .expected == 2 and .unexpected == 4 and .skipped == 1 and .flaky == 1' report.json
    jq '[.. | objects | select(.tests?[0].status=="unexpected") | {key:.title,value:.tests[0].results[0].error.message}] | from_entries' report.json > failures.json
    jq -er '.. | objects | select(.title?=="original failure") | .tests[].results[].attachments[] | select(.name=="stubd requests") | .body | @base64d' report.json >> runner.log
    grep -q 'POST → 404 unmatched' runner.log
  fi
  test "$status" -eq 1
  if grep -Eq 'secret-(path|body|query|header)' runner.log; then exit 1; fi
  failures || { cat failures.json; exit 1; }
  trap - ERR
done

if [[ -n ${2:-} ]]; then exit 0; fi

# Both sets of public types must also coexist in one project.
install "vitest@$(version vitest)"
cp ../vitest/integration.test.mts .
typecheck integration.test.mts integration.spec.mts
