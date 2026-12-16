#!/bin/bash

set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"

echo "Running betterleaks to check for secrets leaks..."
betterleaks fs --no-banner --config "$repo_root/.betterleaks.toml" "$repo_root"
echo "No leaks detected by betterleaks."
