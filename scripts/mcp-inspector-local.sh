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

inspector_port="${CLIENT_PORT:-6274}"
inspector_origin="http://127.0.0.1:${inspector_port}"
callback="${inspector_origin}/oauth/callback"

printf 'MCP endpoint:    %s\n' "$endpoint"
printf 'App origin:      %s\n' "$base"
printf 'Inspector UI:    %s (the Inspector prints the full URL with its token below)\n' "$inspector_origin"
printf 'OAuth callback:  %s\n' "$callback"
printf 'Inspector state: %s\n' "$state_dir"
printf '\n'
printf 'Steps:\n'
printf '  1. Open the Inspector URL printed below. Keep the ?MCP_INSPECTOR_API_TOKEN=... part.\n'
printf '  2. Select the ad-hoc server and click Connect.\n'
printf '  3. The server answers 401. The Inspector opens the OAuth page at:\n'
printf '       %s/oauth/authorize?...\n' "$base"
printf '     Sign in at %s/login if asked.\n' "$base"
printf '     Complete %s/consent or %s/consent/welcome if asked.\n' "$base" "$base"
printf '     On the consent page, check MCP Inspector and the callback %s,\n' "$callback"
printf '     then click Allow.\n'
printf '  4. Back in the Inspector, open Tools and run semanticSearch:\n'
printf '       query:   le principe de Condorcet\n'
printf '       purpose: Test OAuth local\n'
printf '  5. Check the app pages:\n'
printf '       connections: %s/mcp/connections/\n' "$base"
printf '       access log:  %s/mcp/log/\n' "$base"
printf '  6. Revoke the access, run semanticSearch again; it must answer 401.\n'
printf '  7. Press Ctrl-C here, then run: mise run mcp-inspector-reset\n'
printf '\n'
printf 'The Inspector UI stays on 127.0.0.1 by design. The app and the OAuth\n'
printf 'pages use the App origin above.\n'
printf '\n'

MCP_STORAGE_DIR="$state_dir" \
MCP_INSPECTOR_SECRET_STORE=memory \
MCP_AUTO_OPEN_ENABLED="${MCP_AUTO_OPEN_ENABLED:-true}" \
exec mcp-inspector --server-url "$endpoint" --transport http
