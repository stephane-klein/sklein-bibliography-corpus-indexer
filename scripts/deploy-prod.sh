#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

namespace="${PROD_NAMESPACE:?Set PROD_NAMESPACE in mise.local.toml}"

for command_name in kubectl helm; do
    if ! command -v "$command_name" >/dev/null 2>&1; then
        echo "${command_name} not found; run this script through 'mise run deploy-prod'." >&2
        exit 1
    fi
done

chart_dir="helm/sklein-bibliography-corpus-indexer"
chart_file="${chart_dir}/Chart.yaml"
chart_ref="oci://ghcr.io/stephane-klein/charts/sklein-bibliography-corpus-indexer"

local_chart_version="$(awk '$1 == "version:" { print $2; exit }' "$chart_file")"

if [ -z "$local_chart_version" ]; then
    echo "Unable to read the chart version from ${chart_file}." >&2
    exit 1
fi

if [ -n "$(jj diff --from main --to '@-' --name-only -- "$chart_dir")" ]; then
    previous_chart_version="$(jj file show -r main "$chart_file" | awk '$1 == "version:" { print $2; exit }')"

    if [ "$previous_chart_version" = "$local_chart_version" ]; then
        echo "The Helm chart changed since main, but ${chart_file} stays at version ${local_chart_version}." >&2
        echo "Bump the chart version before deploying." >&2
        exit 1
    fi
fi

if ! remote_chart="$(helm show chart "$chart_ref" 2>&1)"; then
    echo "Unable to read the latest published Helm chart from ${chart_ref}: ${remote_chart}" >&2
    echo "Run 'mise run login-ghcr-helm' if the Helm registry session expired." >&2
    exit 1
fi

published_chart_version="$(awk '$1 == "version:" { print $2; exit }' <<<"$remote_chart")"

if [ -z "$published_chart_version" ]; then
    echo "Unable to read the published chart version from ${chart_ref}." >&2
    exit 1
fi

chart_changed=false

if [ "$local_chart_version" != "$published_chart_version" ]; then
    newest_chart_version="$(printf '%s\n%s\n' "$local_chart_version" "$published_chart_version" | sort -V | tail -n 1)"

    if [ "$newest_chart_version" != "$local_chart_version" ]; then
        echo "The published Helm chart (${published_chart_version}) is newer than the local chart (${local_chart_version})." >&2
        exit 1
    fi

    chart_changed=true
fi

mise run publish-on-main-branch
mise run ci-build-push-image --wait

if [ "$chart_changed" = true ]; then
    mise run publish-chart
    echo "Published Helm chart ${local_chart_version}."
    echo "Update the instance chart version and configuration, then deploy the instance."
    echo "The production rollout restart and version check are skipped."
    exit 0
fi

deployments=(deploy/webapp)

if kubectl -n "$namespace" get deploy/worker >/dev/null 2>&1; then
    deployments+=(deploy/worker)
fi

for deployment in "${deployments[@]}"; do
    kubectl -n "$namespace" rollout restart "$deployment"
done

for deployment in "${deployments[@]}"; do
    kubectl -n "$namespace" rollout status "$deployment" --timeout=300s
done

prod_host="$(kubectl -n "$namespace" get ingress -o jsonpath='{.items[0].spec.rules[0].host}')"

if [ -z "$prod_host" ]; then
    echo "Unable to find the production ingress host in namespace ${namespace}." >&2
    exit 1
fi

prod_url="https://${prod_host}/-/version.json"
expected_git_hash="$(jj log -r main --no-graph -T 'commit_id ++ "\n"')"

echo "Checking ${prod_url}..."

attempts=15
interval=2
last_error=""

for attempt in $(seq 1 "$attempts"); do
    if response="$(curl -fsS --max-time 5 "$prod_url" 2>&1)"; then
        returned_git_hash="$(jq -r '.gitHash // ""' <<<"$response" 2>/dev/null || true)"

        if [ "$returned_git_hash" = "$expected_git_hash" ]; then
            echo "Production is up and running the expected commit."
            jq . <<<"$response"
            exit 0
        fi

        last_error="unexpected response: ${response}"
    else
        last_error="request failed: ${response}"
    fi

    if [ "$attempt" -lt "$attempts" ]; then
        sleep "$interval"
    fi
done

echo "Production check failed: ${last_error}" >&2
exit 1
