#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

origin="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN:-}"
if [ -z "$origin" ] && command -v pitchfork >/dev/null 2>&1 && command -v jq >/dev/null 2>&1; then
    origin="$(
        pitchfork list --json --project 2>/dev/null |
            jq -r '.[] | select(.name == "webapp") | .proxy_url // empty' |
            head -1
    )"
fi
if [ -z "$origin" ]; then
    port="$(cat .pitchfork-webapp-port 2>/dev/null || printf '5173')"
    origin="http://localhost:${port}"
fi

base="${origin%/}"
endpoint="${base}/mcp/readonly/"
state_dir="${MCP_INSPECTOR_STATE_DIR:-$PWD/tmp/mcp-inspector}"
mkdir -p "$state_dir"

token_file="$state_dir/api-token"
if [ ! -s "$token_file" ]; then
    (umask 077 && openssl rand -hex 32 > "$token_file")
fi
token="$(cat "$token_file")"

proxy_url="${MCP_INSPECTOR_PROXY_URL:-}"
if [ -n "$proxy_url" ]; then
    printf 'Inspector URL: %s/?MCP_INSPECTOR_API_TOKEN=%s\n' "${proxy_url%/}" "$token"
fi
printf 'MCP endpoint:  %s\n' "$endpoint"
printf 'App origin:    %s\n' "$base"
printf 'State:         %s\n' "$state_dir"

MCP_STORAGE_DIR="$state_dir" \
MCP_INSPECTOR_SECRET_STORE=memory \
MCP_INSPECTOR_API_TOKEN="$token" \
MCP_AUTO_OPEN_ENABLED=false \
CLIENT_PORT="${PORT:-6274}" \
exec mcp-inspector --server-url "$endpoint" --transport http
