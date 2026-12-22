#!/usr/bin/env bash
# Open STU on the local RustFS S3 endpoint for the current worktree.
set -euo pipefail

if [ -z "${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT:-}" ]; then
    echo "RustFS is not running" >&2
    exit 1
fi

root=$(cd "$(dirname "$0")/.." && pwd)
export STU_ROOT_DIR="${STU_ROOT_DIR:-$root/config/stu}"
export AWS_ACCESS_KEY_ID="$SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY"
export AWS_SECRET_ACCESS_KEY="$SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY"

exec stu \
    --endpoint-url "$SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT" \
    --region "${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_REGION:-us-east-1}" \
    --path-style always
