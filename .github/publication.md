# Verify a public release

After npm approval, run **Verify public stubd** on main with the original
**Release stubd** run ID. Run it within the seven-day artifact retention
window. It compares the public npm tarball byte for byte with the build,
then runs the CLI and both SDKs using the example from the release commit.

If publication is still pending, retry this check after approval. It cannot
publish or stage a package. An expired artifact prevents comparison.
