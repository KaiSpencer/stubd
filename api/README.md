# Public API and compatibility

Treat both SDK entry points (`stubd` and `stubd/effect`), their exported
types, error tags, rule encoding and documented behavior as public. The same
policy covers documented CLI commands, flags, exit codes and JSON output,
MCP tool names and schemas, and documented HTTP matching, response and
history semantics. Human-readable formatting, private workspace packages,
deep imports and the internal daemon protocol are implementation details.

Keep patch releases compatible. Prefer optional additions in minor releases.
Treat narrower inputs, removed fields, new cases that break exhaustive
handling and changed defaults as potential breaks. Deprecate first, keep the
old form working for at least one published release and document the
replacement and migration in the relevant guide and changeset. Mark SDK
deprecations with `@deprecated` and flag CLI or MCP deprecations in help or
tool descriptions. Schedule removal or other incompatible changes for a
major release (a minor release during 0.x). Call out the break explicitly
in the release notes.

The artifact job checks [stubd](stubd.api.md) and
[stubd/effect](stubd-effect.api.md) against a fresh npm install of the
tarball. Run `bun run api:update` to rebuild, install and regenerate both
reports. Review `git diff -- api` and commit intentional changes alongside a
consumer test and changeset. Run `bun run api:check` to check the current
`dist/stubd.tgz` without updating the reports.

The generator uses the pinned TypeScript 7 checker under Node to resolve
exports and follow referenced declarations. Each report starts with the
entry point. Supporting declarations retain their original module exports
for context. They do not create additional package entry points. Declaration
ordering or spelling can cause drift even when consumers remain compatible.
Third-party types are referenced by name. Review dependency changes and run
the installed examples, contracts and journeys for behavior and non-SDK
interfaces. Recheck the unstable compiler API when upgrading TypeScript.
