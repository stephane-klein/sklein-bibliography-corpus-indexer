#!/usr/bin/env bash
# Mirror a pages folder to the local RustFS pages bucket, then refresh the
# application cache. Requires the local stack: run `pitchfork start` first.
#
# Usage: scripts/upload-dev-pages.sh [pages-dir] [rclone args...]
# The default pages-dir is fixtures/pages, relative to the repository root.

set -euo pipefail

cd "$(dirname "$0")/../"

pages_dir="fixtures/pages"

if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then
    pages_dir="$1"
    shift
fi

if [ ! -d "$pages_dir" ]; then
    echo "Pages folder not found: $pages_dir" >&2
    exit 1
fi

if [ -z "${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT:-}" ]; then
    echo "RustFS is not running. Start the development stack with: pitchfork start" >&2
    exit 1
fi

if [ -z "${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET:-}" ]; then
    echo "The pages bucket is not configured. Run: mise run ensure-bucket" >&2
    exit 1
fi

dry_run=false

for arg in "$@"; do
    if [ "$arg" = "--dry-run" ]; then
        dry_run=true
    fi
done

# The remote is configured entirely through RCLONE_CONFIG_RUSTFS_* variables.
# Point rclone at an empty config file so it does not warn about the missing
# default config.
export RCLONE_CONFIG="/dev/null"
export RCLONE_CONFIG_RUSTFS_TYPE="s3"
export RCLONE_CONFIG_RUSTFS_PROVIDER="Other"
export RCLONE_CONFIG_RUSTFS_ENDPOINT="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT}"
export RCLONE_CONFIG_RUSTFS_REGION="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_REGION:-us-east-1}"
export RCLONE_CONFIG_RUSTFS_ACCESS_KEY_ID="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY}"
export RCLONE_CONFIG_RUSTFS_SECRET_ACCESS_KEY="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY}"
export RCLONE_CONFIG_RUSTFS_FORCE_PATH_STYLE="true"

rclone sync "$pages_dir" "rustfs:${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET}" "$@"

if [ "$dry_run" = true ]; then
    echo "Dry run: the pages cache was not refreshed." >&2
    exit 0
fi

if [ -z "${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL:-}" ]; then
    echo "The webapp URL is not set. Start the development stack with: pitchfork start" >&2
    exit 1
fi

if [ -z "${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN:-}" ]; then
    echo "The admin token is not set. Check .envrc." >&2
    exit 1
fi

refresh_url="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL%/}/api/v1/admin/pages/cache/refresh"

curl --fail --silent --show-error \
    -X POST \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN}" \
    "$refresh_url"
echo
