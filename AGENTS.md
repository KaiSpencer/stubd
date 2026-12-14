# Working on stubd

Read [the pinned Effect guide](repos/effect/LLMS.md) before writing Effect code.
Use [Schema examples](repos/effect/packages/effect/SCHEMA.md), library source
and tests in repos/effect as a read-only reference. Import installed packages.
Never edit, format, test or build the vendored tree as part of stubd.

The squashed subtree matches effect@4.2.1. When upgrading, align the workspace
catalog and refresh from the matching tag with
`git subtree pull --prefix=repos/effect https://github.com/Effect-TS/effect.git effect@VERSION --squash`.

Keep runtime and core platform independent. Define validation, results and
errors once with Effect Schema. Keep runPromise at process and Promise SDK
boundaries. Exercise real HTTP via tests/contracts and process boundaries via
tests/journeys. Run `bun run verify` before handing back changes.
