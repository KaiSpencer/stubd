# Updating Effect

Renovate leaves the Effect runtime group disabled because a package-only PR
would leave the vendored reference behind. It can propose `@effect/tsgo`
updates separately. Check plugin compatibility with TypeScript and run
`bun run check:effect` on those PRs.

Start on a clean, up-to-date main with full subtree history, a Git identity,
`git subtree`, the pinned Bun and access to GitHub and npm. Run
`bun run update:effect VERSION` with a newer stable release in x.y.z form.

The command runs the [squashed subtree pull](../AGENTS.md) in a temporary
worktree and compares the resulting tree with the upstream release tag.
It updates the three runtime catalog entries, refreshes the lockfile without
install scripts and updates the pinned examples and contributor guidance.
Only after those versions agree does it create a local
`update/effect-VERSION` branch. It leaves the original checkout in place,
refuses to overwrite existing branches and never pushes.

Switch to the prepared branch and run `bun install --frozen-lockfile` and
`bun run verify`. Review lockfile changes, version-specific guidance such as
Schema behavior in AGENTS.md, and any API changes. Include a changeset for
user-facing changes. Preserve the subtree merge history so the next pull can
find the previous split.
