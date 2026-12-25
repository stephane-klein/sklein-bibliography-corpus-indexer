#!/usr/bin/env bash
# Write or remove .pitchfork-rustrak.env and restart the running application
# daemons so they read or forget the local DSN.
set -euo pipefail

cd "$(dirname "$0")/.."

mode="${1:-}"
env_file=".pitchfork-rustrak.env"

case "$mode" in
    enable)
        project_id="$(sed -n 's/^id = \([0-9][0-9]*\)$/\1/p' config/rustrak/rustrak.toml | head -1)"
        sentry_key="$(sed -n 's/^sentry_key = "\([0-9a-f]\{32\}\)"$/\1/p' config/rustrak/rustrak.toml | head -1)"

        if [ -z "$project_id" ] || [ -z "$sentry_key" ]; then
            echo "Rustrak project id or sentry_key is missing from config/rustrak/rustrak.toml." >&2
            exit 1
        fi

        port="${PITCHFORK_PORT:-}"

        if [ -z "$port" ]; then
            port="$(podman compose port rustrak 8080 2>/dev/null | awk -F: 'NF {print $NF}' || true)"
        fi

        if [ -z "$port" ]; then
            echo "The local Rustrak port could not be resolved." >&2
            exit 1
        fi

        umask 077
        cat >"$env_file" <<EOF
PUBLIC_RUSTRAK_DSN=http://${sentry_key}@127.0.0.1:${port}/${project_id}
SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL=http://127.0.0.1:${port}
PUBLIC_RUSTRAK_ENVIRONMENT=development
EOF
        ;;
    disable)
        rm -f "$env_file"
        ;;
    *)
        echo "Usage: scripts/rustrak-sync-app-env.sh enable|disable" >&2
        exit 2
        ;;
esac

for daemon in webapp worker preview; do
    status="$(pitchfork status "$daemon" --json 2>/dev/null | jq -r '.status // empty' 2>/dev/null || true)"

    if [ "$status" = "running" ]; then
        pitchfork restart "$daemon" >/dev/null 2>&1 || true
    fi
done
