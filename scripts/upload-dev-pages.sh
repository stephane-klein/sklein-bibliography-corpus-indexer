#!/usr/bin/env bash
# Mirror the development pages to the local RustFS pages bucket.
# Requires the local stack: run `pitchfork start` first.

set -euo pipefail

cd "$(dirname "$0")/../"

if [ -z "${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT:-}" ]; then
    echo "RustFS is not running. Start the development stack with: pitchfork start" >&2
    exit 1
fi

if [ -z "${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET:-}" ]; then
    echo "The pages bucket is not configured. Run: mise run ensure-bucket" >&2
    exit 1
fi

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

exec rclone sync fixtures/pages "rustfs:${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET}" "$@"
