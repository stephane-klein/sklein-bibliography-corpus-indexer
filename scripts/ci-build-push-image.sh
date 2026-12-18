#!/usr/bin/env bash
set -euo pipefail

wait_for_run=false

while [ "$#" -gt 0 ]; do
    case "$1" in
        --wait)
            wait_for_run=true
            ;;
        *)
            echo "Unknown argument: $1" >&2
            exit 1
            ;;
    esac
    shift
done

workflow="build-push-image.yml"

if [ "$wait_for_run" != "true" ]; then
    gh workflow run "$workflow" --ref main
    exit 0
fi

previous_run_id="$(gh run list --workflow "$workflow" --branch main --limit 1 --json databaseId --jq '.[0].databaseId // 0')"

gh workflow run "$workflow" --ref main

echo "Waiting for the workflow run to appear..." >&2

run_id=""
for _ in $(seq 1 30); do
    latest_run_id="$(gh run list --workflow "$workflow" --branch main --limit 1 --json databaseId --jq '.[0].databaseId // 0')"
    if [ "$latest_run_id" -gt "$previous_run_id" ]; then
        run_id="$latest_run_id"
        break
    fi
    sleep 2
done

if [ -z "$run_id" ]; then
    echo "Error: the workflow run did not appear after 60 seconds" >&2
    exit 1
fi

gh run watch "$run_id" --exit-status
