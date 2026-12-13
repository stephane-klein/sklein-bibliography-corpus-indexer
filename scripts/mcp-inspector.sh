#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

origin="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN:-}"
if [ -z "$origin" ]; then
    port="$(cat .pitchfork-webapp-port 2>/dev/null || printf '5173')"
    origin="http://localhost:${port}"
fi

base="${origin%/}"
endpoint="${base}/mcp/readonly/"

if ! command -v mcp-inspector >/dev/null 2>&1; then
    printf 'mcp-inspector is not installed.\nRun: mise install\n' >&2
    exit 1
fi

if ! curl -fsS "${base}/-/healthy" >/dev/null; then
    printf 'The webapp is not reachable at %s.\n' "$base" >&2
    printf 'Start it with: pitchfork start webapp\n' >&2
    exit 1
fi

state_dir="${MCP_INSPECTOR_STATE_DIR:-$PWD/tmp/mcp-inspector}"
mkdir -p "$state_dir"

printf 'MCP endpoint: %s\n' "$endpoint"
printf 'Inspector state: %s\n' "$state_dir"
printf '\n'
printf 'In MCP Inspector:\n'
printf '  1. Select the ad-hoc server and click Connect.\n'
printf '  2. Sign in, complete any consent screen, then authorize the client.\n'
printf '  3. Open Tools, run semanticSearch with a query and a purpose.\n'
printf '  4. Revoke the access at %s/my/connections/\n' "$base"
printf '  5. Run mise run mcp-inspector-reset to clear the local state.\n'
printf '\n'

MCP_STORAGE_DIR="$state_dir" \
MCP_INSPECTOR_SECRET_STORE=memory \
MCP_AUTO_OPEN_ENABLED="${MCP_AUTO_OPEN_ENABLED:-true}" \
exec mcp-inspector --server-url "$endpoint" --transport http
