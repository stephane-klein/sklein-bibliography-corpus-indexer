#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

requested_dump="${1:-}"

url="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL:-}"

if [ -z "$url" ] && [ "${_SKLEIN_IMPORT_PROD_DB_ENV_LOADED:-}" != "1" ]; then
    # When the script is called directly, ask mise to load the project
    # environment once. The guard stops the recursion when the container is
    # stopped and the URL stays empty.
    export _SKLEIN_IMPORT_PROD_DB_ENV_LOADED=1
    exec mise exec -- "$0" "$@"
fi

if [ -z "$url" ]; then
    echo "Local PostgreSQL is not reachable: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL is empty." >&2
    echo "Start it with: pitchfork start postgres" >&2
    exit 1
fi

case "$url" in
    *@127.0.0.1:*|*@localhost:*|*@\[::1\]:*) ;;
    *)
        echo "Refusing to restore: the connection URL does not point to localhost." >&2
        exit 1
        ;;
esac

dump="${requested_dump:-${DUMP_FILE:-}}"

# Allow passing only the file name for a dump stored in dumps/.
if [ -n "$dump" ] && [ ! -f "$dump" ] && [[ "$dump" != */* ]] && [ -f "dumps/$dump" ]; then
    dump="dumps/$dump"
fi

if [ -z "$dump" ]; then
    if [ ! -d dumps ]; then
        echo "No dump directory found: dumps/" >&2
        echo "Run 'mise run dump-prod-db' first." >&2
        exit 1
    fi

    mapfile -t dump_files < <(find dumps -maxdepth 1 -type f -name '*.dump' -printf '%p\n' | sort -r)

    if [ "${#dump_files[@]}" -eq 0 ]; then
        echo "No dump found in dumps/." >&2
        echo "Run 'mise run dump-prod-db' first." >&2
        exit 1
    fi

    if [ "${#dump_files[@]}" -eq 1 ]; then
        dump="${dump_files[0]}"
        echo "Using the only dump: $dump" >&2
    else
        if [ ! -t 0 ]; then
            echo "Several dumps found in dumps/. Pass one explicitly:" >&2
            echo "  mise run import-prod-db -- <path>" >&2
            exit 1
        fi

        echo "Available dumps (newest first):" >&2
        for i in "${!dump_files[@]}"; do
            printf '%2d) %s (%s)\n' "$((i + 1))" "${dump_files[$i]}" "$(du -h "${dump_files[$i]}" | cut -f1)" >&2
        done

        while true; do
            printf 'Select a dump [1-%d]: ' "${#dump_files[@]}" >&2
            read -r choice
            if [[ "$choice" =~ ^[1-9][0-9]*$ ]] && [ "$choice" -le "${#dump_files[@]}" ]; then
                dump="${dump_files[$((choice - 1))]}"
                break
            fi
            echo "Invalid choice." >&2
        done
    fi
fi

if [ ! -f "$dump" ]; then
    echo "Dump file not found: $dump" >&2
    echo "Run 'mise run dump-prod-db' first." >&2
    exit 1
fi

if ! pg_restore --list "$dump" > /dev/null; then
    echo "The dump is not a valid custom-format archive: $dump" >&2
    exit 1
fi

target_database="$(psql "$url" -X -At -v ON_ERROR_STOP=1 -c "SELECT current_database()")"
echo "Target: database=$target_database host=localhost"

for daemon in webapp preview; do
    pitchfork stop "$daemon" > /dev/null 2>&1 || true
done

jobs="${PG_RESTORE_JOBS:-4}"

echo "Restoring $dump ..."
pg_restore \
    --dbname="$url" \
    --clean \
    --if-exists \
    --no-owner \
    --no-privileges \
    --jobs="$jobs" \
    --verbose \
    "$dump"

echo "Applying migrations ..."
pnpm migrate

echo "Analyzing tables ..."
psql "$url" -X -v ON_ERROR_STOP=1 -c "ANALYZE"

echo "Restored row counts:"
psql "$url" -X -P pager=off -c "
    SELECT 'hierarchical_content_nodes' AS table_name, count(*) FROM hierarchical_content_nodes
    UNION ALL
    SELECT 'content_chunks', count(*) FROM content_chunks
    UNION ALL
    SELECT 'users', count(*) FROM users;
"
