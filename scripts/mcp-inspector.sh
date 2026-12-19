#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

fail() {
    printf 'Error: %s\n' "$1" >&2
    exit 1
}

if ! command -v pitchfork >/dev/null 2>&1; then
    fail "pitchfork is required; run mise install."
fi
if ! command -v jq >/dev/null 2>&1; then
    fail "jq is required; run mise install."
fi

daemon_status="$(pitchfork status mcp-inspector --json 2>/dev/null | jq -r '.status // empty' 2>/dev/null || true)"
if [ "$daemon_status" != "running" ] && command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q ':6274 '; then
    printf 'Note: port 6274 is already in use. Stop the foreground Inspector with Ctrl-C to let the daemon use it.\n' >&2
fi

pitchfork start mcp-inspector >/dev/null 2>&1 || true

token=""
inspector_url=""
app_origin=""
attempt=0

while [ "$attempt" -lt 30 ]; do
    daemon_status="$(pitchfork status mcp-inspector --json 2>/dev/null | jq -r '.status // empty' 2>/dev/null || true)"
    if [ -s tmp/mcp-inspector/api-token ]; then
        token="$(cat tmp/mcp-inspector/api-token)"
    fi
    inspector_url="$(
        pitchfork list --json --project 2>/dev/null |
            jq -r '.[] | select(.name == "mcp-inspector") | .proxy_url // empty' |
            head -1
    )"
    app_origin="$(
        pitchfork list --json --project 2>/dev/null |
            jq -r '.[] | select(.name == "webapp") | .proxy_url // empty' |
            head -1
    )"
    if [ "$daemon_status" = "running" ] && [ -n "$token" ] && [ -n "$inspector_url" ] && [ -n "$app_origin" ]; then
        break
    fi
    attempt=$((attempt + 1))
    sleep 1
done

[ "$daemon_status" = "running" ] || fail "the Inspector daemon is not running; check: pitchfork logs mcp-inspector"
[ -n "$token" ] || fail "the Inspector token was not created; check: pitchfork logs mcp-inspector"
[ -n "$inspector_url" ] || fail "the Inspector proxy URL is missing; check: pitchfork proxy status"
[ -n "$app_origin" ] || fail "the webapp proxy URL is missing; check: pitchfork proxy status"

inspector_url="${inspector_url%/}"
app_origin="${app_origin%/}"
endpoint="${app_origin}/mcp/readonly/"
callback="${inspector_url}/oauth/callback"

printf 'Inspector URL:  %s/?MCP_INSPECTOR_API_TOKEN=%s\n' "$inspector_url" "$token"
printf 'MCP endpoint:   %s\n' "$endpoint"
printf 'App origin:     %s\n' "$app_origin"
printf 'OAuth callback: %s\n' "$callback"
printf '\n'
printf 'Steps:\n'
printf '  1. Open the Inspector URL above.\n'
printf '  2. Select the ad-hoc server and click Connect.\n'
printf '  3. The server answers 401. The Inspector opens the OAuth page at:\n'
printf '       %s/oauth/authorize?...\n' "$app_origin"
printf '     Sign in at %s/login if asked.\n' "$app_origin"
printf '     Complete %s/consent or %s/consent/welcome if asked.\n' "$app_origin" "$app_origin"
printf '     On the consent page, check MCP Inspector and the callback %s,\n' "$callback"
printf '     then click Allow.\n'
printf '  4. Back in the Inspector, open Tools and run semanticSearch:\n'
printf '       query:   le principe de Condorcet\n'
printf '       purpose: Test OAuth local\n'
printf '  5. Check the app pages:\n'
printf '       connections: %s/mcp/connections/\n' "$app_origin"
printf '       access log:  %s/mcp/log/\n' "$app_origin"
printf '  6. Revoke the access, run semanticSearch again; it must answer 401.\n'
printf '  7. Stop with: pitchfork stop mcp-inspector\n'
printf '     Reset with: mise run mcp-inspector-reset\n'
printf '\n'
printf 'The Inspector runs under Pitchfork. The token is stable until reset.\n'
printf 'Use mise run mcp-inspector-local for the foreground Inspector.\n'
