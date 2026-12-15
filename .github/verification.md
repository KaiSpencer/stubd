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
