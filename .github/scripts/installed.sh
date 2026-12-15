#!/usr/bin/env bash
set -euo pipefail

consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
echo '{"private":true,"type":"module"}' > "$consumer/package.json"
npm install --prefix "$consumer" --ignore-scripts --prefer-offline --no-audit --no-fund "$PWD/dist/stubd.tgz"
cp examples/consumer.mts "$consumer/"
if [[ "$1" == stable ]]; then
  # Stable Bun only consumes the package built by the pinned toolchain.
  bun --revision
  (cd "$consumer" && bun consumer.mts)
  exit 0
fi

node --version
if [[ $(node -p 'process.versions.node.split(".")[0]') == 22 ]]; then
  # Node 22 needs the example's await using lowered. Leave SDK imports intact.
  node_modules/.bin/tsc --ignoreConfig --noCheck --target es2022 --module nodenext \
    --outDir "$consumer" examples/consumer.mts
  node "$consumer/consumer.mjs"
else
  node "$consumer/consumer.mts"
fi

journeys() (
  local args=(test --preload ./tests/e2e/Contract.ts --concurrent --max-concurrency=4 ./tests/journeys)
  local report
  if [[ -n ${STUBD_JUNIT_DIR:-} ]]; then
    report=$(mktemp -d "$STUBD_JUNIT_DIR/$2-XXXXXX")
    args+=(--reporter=junit "--reporter-outfile=$report/raw.xml")
    exec >/dev/null 2>&1
  fi
  STUBD_BIN="$1" STUBD_VIA=process STUBD_CHECK_COVERAGE=1 bun "${args[@]}"
)
if [[ $(uname -s) == Darwin ]]; then
  bun -e 'import { buildBinary } from "./scripts/Build.ts"; buildBinary("dist")'
  journeys dist/stubd binary
fi
STUBD_TEST_PATH="$(dirname "$(node -p 'process.execPath')"):/usr/bin:/bin" \
  journeys "$consumer/node_modules/.bin/stubd" installed
