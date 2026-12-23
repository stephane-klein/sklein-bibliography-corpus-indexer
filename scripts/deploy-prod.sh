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
