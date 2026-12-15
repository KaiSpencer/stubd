#!/usr/bin/env bash
set -euo pipefail
if [[ ${1:-} == --update ]]; then
  bun -e 'import { buildPackage } from "./scripts/Build"; await buildPackage("dist")'
fi
consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
echo '{"private":true,"type":"module"}' > "$consumer/package.json"
npm install --prefix "$consumer" --ignore-scripts --prefer-offline --no-fund --no-audit "$PWD/dist/stubd.tgz"
node scripts/ApiReport.ts "$consumer" "$@"
