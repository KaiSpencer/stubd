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

When changing SDK types, extend the installed consumer in
[examples/consumer.mts](../examples/consumer.mts). Verification checks both
entry points against the packed declarations and runs the example.
