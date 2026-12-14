#!/usr/bin/env bash
set -euo pipefail
version=$(jq -er .version packages/stubd/package.json)
tar -xOf dist/stubd.tgz package/package.json | jq -e --arg version "$version" '
  .name == "stubd" and .version == $version and
  .private != true and .publishConfig.access == "public"
'
