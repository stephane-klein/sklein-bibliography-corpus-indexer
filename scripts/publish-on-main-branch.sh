#!/usr/bin/env bash

set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root"

node scripts/check-cli-version.js '@-'
jj bookmark set main -r @-
jj git push -b main
