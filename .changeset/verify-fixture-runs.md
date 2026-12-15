---
"stubd": minor
---

Check exact request counts with `expect.times` on fixture routes. Use `stubd run --strict` to fail on unmatched traffic. Failed checks turn a successful command into exit 2 and preserve an existing command failure.

Use `--format json` to collect a verification report on stdout with child logs on stderr. Inspect field-level mismatch reasons and discover the report schema with `stubd describe run`. The fixture schema now includes field descriptions and examples for editors.
