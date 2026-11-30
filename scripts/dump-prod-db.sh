#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

namespace="${CNPG_NAMESPACE:?Set CNPG_NAMESPACE in mise.local.toml}"
cluster="${CNPG_CLUSTER:?Set CNPG_CLUSTER in mise.local.toml}"
database="${CNPG_DATABASE:-$cluster}"
timestamp="$(date '+%Y%m%d-%H%M%S')"
output="${DUMP_FILE:-dumps/prod-db-${timestamp}.dump}"

if ! command -v kubectl >/dev/null 2>&1; then
    echo "kubectl not found; run this script through 'mise run dump-prod-db'." >&2
    exit 1
fi

if ! command -v pg_restore >/dev/null 2>&1; then
    echo "pg_restore not found; run this script through 'mise run dump-prod-db'." >&2
    exit 1
fi

primary="$(kubectl get cluster "$cluster" -n "$namespace" -o jsonpath='{.status.currentPrimary}')"
if [ -z "$primary" ]; then
    primary="${cluster}-1"
fi

umask 077
mkdir -p "$(dirname "$output")"

partial="${output}.partial"
rm -f "$partial"
trap 'rm -f "$partial"' EXIT

echo "Dumping: context=$(kubectl config current-context) namespace=$namespace cluster=$cluster primary=$primary database=$database" >&2
echo "Output: $output" >&2

kubectl exec -n "$namespace" "$primary" -c postgres -- \
    pg_dump \
        --username=postgres \
        --dbname="$database" \
        --format=custom \
        --compress=gzip:6 \
        --lock-wait-timeout=30s \
        --verbose \
    > "$partial"

mv "$partial" "$output"
pg_restore --list "$output" > /dev/null

echo "Dump written: $(du -h "$output" | cut -f1)" >&2
sha256sum "$output" >&2
printf '%s\n' "$output"
