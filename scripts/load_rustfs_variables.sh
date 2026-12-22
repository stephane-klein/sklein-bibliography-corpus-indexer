#!/usr/bin/env bash
# Resolve the local RustFS endpoint from the running compose container.
# The host port is random, so it is read from the container on every run.
# Keep the access key and the secret aligned with compose.yaml.

RUSTFS_CONTAINER_ID=$(podman ps --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" --filter "label=com.docker.compose.service=rustfs" --format '{{.ID}}')

RUSTFS_S3_PORT=""

if [ -n "$RUSTFS_CONTAINER_ID" ]; then
    RUSTFS_S3_PORT=$(podman inspect "$RUSTFS_CONTAINER_ID" | jq -r '.[0].NetworkSettings.Ports["9000/tcp"][0].HostPort')
fi

if [ -n "$RUSTFS_S3_PORT" ] && [ "$RUSTFS_S3_PORT" != "null" ]; then
    export SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT="http://127.0.0.1:${RUSTFS_S3_PORT}"
    export SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_REGION="us-east-1"
    export SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_BUCKET="sklein-bibliography-corpus-sources"
    export SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET="sklein-bibliography-corpus-pages"
    export SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_IMPORTS_BUCKET="sklein-bibliography-corpus-imports"
    export SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY="sklein-corpus"
    export SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY="change-me-rustfs-dev-secret"
else
    unset SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT
    unset SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_REGION
    unset SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_BUCKET
    unset SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET
    unset SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_IMPORTS_BUCKET
    unset SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY
    unset SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY
fi

unset RUSTFS_CONTAINER_ID RUSTFS_S3_PORT
