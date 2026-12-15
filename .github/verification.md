# Verification and CI

## Reading a failed check

Open the job summary for the stage duration and exit status. The tests and
artifacts jobs also report counts and timings per Bun invocation. Download
the stage's reports artifact within five days for JUnit XML and diagnostics.
The source suite covers tests outside journeys. The journeys suite uses the
source CLI. The binary and installed suites use the AOT executable and npm
installation respectively.

A diagnostic identifies the test file, declaration line, case number and
adapter when available. A shared contract can point to its registration
helper. Reproduce locally with `bun run verify --stage=tests` or
`bun run verify --stage=artifacts` for the original failure. CI suppresses
the Bun test streams and builds fresh XML from selected metadata and fixed
failure categories. Raw messages, payloads and socket paths stay out of the
reports. If the test process stops before writing XML, the summary says so
and the command's exit status still determines the result.

Run `python3 -B .github/scripts/test_report.py` for the reporting fixtures.
To exercise a stage locally, set `RUNNER_TEMP` to a scratch directory and run
`python3 .github/scripts/report.py tests bun run verify --stage=tests`.
The wrapper writes files under `$RUNNER_TEMP/stubd-reports`.

## Runtime support and release checks

The installed CLI and SDK target Node 22.19.0 or later on the 22.x line,
Node 24 and Node 26. The floor follows the Node platform dependency on
Undici. On Node 22 use explicit `api.close()` in a `finally` block or compile
`await using` before running the example. Full workspace verification uses
Node 26 and the pinned Bun revision. Stable Bun is a supported SDK consumer.

Nightly maintenance and release candidates share the following checks.
Release staging downloads the Linux tarball only after every lane succeeds.

| Runner | Coverage |
| --- | --- |
| Linux with Node 26 | Pinned Bun builds the package and executable. Run artifact verification and package metadata checks, then upload the tarball. |
| Linux with Node 22.19.0 | Install that tarball, compile the consumer example for Node 22 and run the SDK and installed CLI journeys. |
| macOS with Node 24 | Install the same tarball and exercise the SDK. Build the native executable and run process journeys against it and the installed CLI, including socket recovery, SIGTERM and daemon cleanup. |
| Linux with stable Bun | Install the tarball externally and run the JavaScript and Effect SDK example with stable Bun. |

Nightly maintenance separately runs full verification on the latest Bun
canary. PRs and merge groups keep their existing Linux stage matrix.
