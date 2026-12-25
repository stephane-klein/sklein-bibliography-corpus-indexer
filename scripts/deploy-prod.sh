#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

namespace="${PROD_NAMESPACE:?Set PROD_NAMESPACE in mise.local.toml}"

if ! command -v kubectl >/dev/null 2>&1; then
    echo "kubectl not found; run this script through 'mise run deploy-prod'." >&2
    exit 1
fi

mise run publish-on-main-branch
mise run ci-build-push-image --wait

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
