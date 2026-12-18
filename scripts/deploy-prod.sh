#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

namespace="${PROD_NAMESPACE:?Set PROD_NAMESPACE in mise.local.toml}"
deployment="${PROD_DEPLOYMENT:?Set PROD_DEPLOYMENT in mise.local.toml}"

if ! command -v kubectl >/dev/null 2>&1; then
    echo "kubectl not found; run this script through 'mise run deploy-prod'." >&2
    exit 1
fi

mise run publish-on-main-branch
mise run ci-build-push-image --wait

kubectl -n "$namespace" rollout restart "deploy/$deployment"
kubectl -n "$namespace" rollout status "deploy/$deployment" --timeout=300s
