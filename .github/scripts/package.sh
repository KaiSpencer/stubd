#!/usr/bin/env bash
set -euo pipefail
version=$(jq -er .version packages/stubd/package.json)
head=$(git rev-parse --verify HEAD)
tar -xOf dist/stubd.tgz package/package.json | jq -e --arg version "$version" --arg head "$head" '
  .name == "stubd" and .version == $version and
  .gitHead == $head and
  .private != true and .publishConfig.access == "public"
'
