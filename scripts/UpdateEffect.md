# Updating Effect

On a clean upgrade branch, replace VERSION with the target stable release.

```sh
git subtree pull --prefix=repos/effect https://github.com/Effect-TS/effect.git effect@VERSION --squash
bun run update:effect VERSION
bun install --frozen-lockfile
bun run verify
```

The update command checks the three vendored package versions, then updates
the workspace catalog, guide pins and lockfile in place. Review the diff and
version-specific guidance before committing. Preserve the subtree merge for
future pulls. Renovate handles the compiler plugin separately.
