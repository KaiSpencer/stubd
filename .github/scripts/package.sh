#!/usr/bin/env bash
set -euo pipefail
archive=dist/stubd.tgz
version=$(jq -er .version packages/stubd/package.json)
head=$(git rev-parse --verify HEAD)
tar -xOf "$archive" package/package.json | jq -e --arg version "$version" --arg head "$head" --slurpfile workspace package.json '
  $workspace[0].workspaces.catalog as $catalog |
  .name == "stubd" and .version == $version and
  .gitHead == $head and
  .private != true and .publishConfig.access == "public" and
  .type == "module" and (.exports | keys) == [".", "./bun", "./effect", "./fixture", "./jest", "./playwright", "./schema.json", "./vitest"] and
  .peerDependencies == {"@jest/globals":"^30.5.2","jest":"^30.5.2","vitest":"^5.1.2","@playwright/test":"^1.66.0"} and
  .peerDependenciesMeta == {"@jest/globals":{"optional":true},"jest":{"optional":true},"vitest":{"optional":true},"@playwright/test":{"optional":true}} and
  .dependencies == {
    effect: $catalog.effect,
    "@effect/platform-bun": $catalog["@effect/platform-bun"],
    "@effect/platform-node": $catalog["@effect/platform-node"]
  } and
  (has("devDependencies") or has("optionalDependencies") or
   has("bundledDependencies") or has("bundleDependencies") | not)
'

# Compare every archive member against the public declaration graph and fixed assets.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export LC_ALL=C
{
  printf 'package/%s\n' package.json README.md LICENSE THIRD_PARTY_NOTICES.txt cli.js schema.json {node,bun}/{index,bun,effect,fixture,jest,playwright,vitest}.js
  bun -e 'import { publicDeclarations } from "./scripts/Build";
    for (const file of publicDeclarations("dist/decl/packages"))
      console.log("package/types/" + file)'
} | sort > "$tmp/expected"
tar -tzf "$archive" | sort > "$tmp/actual"
diff -u "$tmp/expected" "$tmp/actual"

tar -xOf "$archive" package/schema.json | cmp - apps/docs/public/schemas/v1.json
packed=$(wc -c < "$archive")
unpacked=$(tar -xOf "$archive" | wc -c)
printf 'stubd.tgz contains %d files, %d bytes packed, %d bytes unpacked\n' \
  "$(wc -l < "$tmp/actual")" "$packed" "$unpacked" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
node_modules/.bin/publint run "$archive" --strict
node_modules/.bin/attw --profile esm-only --no-definitely-typed "$archive"
