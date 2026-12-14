#!/usr/bin/env bash
set -euo pipefail
cd "$RUNNER_TEMP"
curl -fsSL --retry 3 https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz -o actionlint.tar.gz
echo '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8  actionlint.tar.gz' | sha256sum -c -
tar -xzf actionlint.tar.gz actionlint
cd "$GITHUB_WORKSPACE"
"$RUNNER_TEMP/actionlint" .github/workflows/*.yml
shellcheck .github/scripts/*.sh
