# Verifying a public npm release

**Verify public stubd** checks successful main staging runs from the past
14 days every six hours. A registry 404 is pending for seven days from the
run's creation, then fails. For an immediate check or a later approval,
dispatch **Verify public stubd** on main with the original **Release stubd**
run ID. Manual checks require the version to be public. Repeating a check
only reads GitHub and npm and uses a fresh temporary consumer.

The job checks the exact version's npm SHA-512 integrity, package identity
and commit, then runs the CLI, both SDKs, README example, terminal recipe and skill
from that commit. It also compares the download with the original verified
tarball while retained (seven days). A warning means the artifact was
unavailable and independent byte comparison was skipped. Investigate any
mismatch before trusting the package. Retry transient failures with the
verification workflow. Release dispatch can submit another stage.
