#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

namespace="${CNPG_NAMESPACE:?Set CNPG_NAMESPACE in mise.local.toml}"
cluster="${CNPG_CLUSTER:?Set CNPG_CLUSTER in mise.local.toml}"
database="${CNPG_DATABASE:-$cluster}"

if ! command -v kubectl >/dev/null 2>&1; then
    echo "kubectl not found; run this script through 'mise run size-prod-db'." >&2
    exit 1
fi

primary="$(kubectl get cluster "$cluster" -n "$namespace" -o jsonpath='{.status.currentPrimary}')"
if [ -z "$primary" ]; then
    primary="${cluster}-1"
fi

echo "Production: context=$(kubectl config current-context) namespace=$namespace cluster=$cluster primary=$primary database=$database"

kubectl exec -n "$namespace" "$primary" -c postgres -- \
    psql -U postgres -d "$database" -X -P pager=off -v ON_ERROR_STOP=1 \
    -c "SELECT pg_size_pretty(pg_database_size(current_database())) AS database_size;" \
    -c "SELECT pg_size_pretty(coalesce(sum(size), 0)) AS wal_size FROM pg_ls_waldir();" \
    -c "
        SELECT c.relname AS table_name,
               pg_size_pretty(pg_total_relation_size(c.oid)) AS total,
               pg_size_pretty(pg_table_size(c.oid)) AS table_and_toast,
               pg_size_pretty(pg_indexes_size(c.oid)) AS indexes
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relkind = 'r'
         ORDER BY pg_total_relation_size(c.oid) DESC
         LIMIT 10;
    " \
    -c "
        SELECT c.relname AS index_name,
               pg_size_pretty(pg_relation_size(c.oid)) AS size
          FROM pg_class c
          JOIN pg_index i ON i.indexrelid = c.oid
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
         ORDER BY pg_relation_size(c.oid) DESC
         LIMIT 10;
    "
