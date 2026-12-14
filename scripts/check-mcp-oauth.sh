#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

fail() {
    printf 'Error: %s\n' "$1" >&2
    exit 1
}

if ! command -v jq >/dev/null 2>&1; then
    fail "jq is required; install it with mise."
fi

origin="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN:-}"
if [ -z "$origin" ] && command -v pitchfork >/dev/null 2>&1; then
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
prm_url="${base}/.well-known/oauth-protected-resource/mcp/readonly"
metadata_url="${base}/.well-known/oauth-authorization-server"

if ! curl -fsS "${base}/-/healthy" >/dev/null; then
    fail "the webapp is not reachable at ${base}; start it with: pitchfork start webapp"
fi

if ! prm="$(curl -fsS "$prm_url")"; then
    fail "cannot read ${prm_url}"
fi

resource="$(printf '%s' "$prm" | jq -r '.resource // empty')"
issuer="$(printf '%s' "$prm" | jq -r '.authorization_servers[0] // empty')"

[ "$resource" = "$endpoint" ] ||
    fail "the PRM resource is '${resource}', expected '${endpoint}'."
[ "$issuer" = "$base" ] ||
    fail "the PRM authorization server is '${issuer}', expected '${base}'."
printf '%s' "$prm" | jq -e '.scopes_supported | index("mcp:read")' >/dev/null ||
    fail "the PRM does not announce the mcp:read scope."

if ! metadata="$(curl -fsS "$metadata_url")"; then
    fail "cannot read ${metadata_url}"
fi

metadata_issuer="$(printf '%s' "$metadata" | jq -r '.issuer // empty')"

[ "$metadata_issuer" = "$base" ] ||
    fail "the authorization server issuer is '${metadata_issuer}', expected '${base}'."
printf '%s' "$metadata" | jq -e '.authorization_response_iss_parameter_supported == true' >/dev/null ||
    fail "the authorization server does not announce issuer identification."
printf '%s' "$metadata" | jq -e '.code_challenge_methods_supported | index("S256")' >/dev/null ||
    fail "the authorization server does not announce the S256 code challenge."
printf '%s' "$metadata" | jq -e '.registration_endpoint and .token_endpoint' >/dev/null ||
    fail "the authorization server does not announce the registration and token endpoints."

headers="$(
    curl -sS -D - -o /dev/null -X POST "$endpoint" \
        -H 'Content-Type: application/json' \
        -H 'Accept: application/json, text/event-stream' \
        --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'
)"
status="$(printf '%s' "$headers" | awk 'NR==1 {print $2}')"

[ "$status" = "401" ] ||
    fail "the MCP endpoint answered ${status}, expected 401."

challenge="$(printf '%s' "$headers" | tr -d '\r' | grep -i '^www-authenticate:' || true)"

[ -n "$challenge" ] ||
    fail "the MCP 401 response has no WWW-Authenticate header."
printf '%s' "$challenge" | grep -qi "resource_metadata=\"${prm_url}\"" ||
    fail "the WWW-Authenticate header does not point to ${prm_url}."
printf '%s' "$challenge" | grep -qi 'scope="mcp:read"' ||
    fail "the WWW-Authenticate header does not announce the mcp:read scope."

printf 'OAuth discovery is correct.\n'
printf '  issuer:      %s\n' "$base"
printf '  resource:    %s\n' "$endpoint"
printf '  registration: %s\n' "$(printf '%s' "$metadata" | jq -r '.registration_endpoint')"
printf 'The MCP endpoint returns 401 with a Bearer challenge.\n'
printf 'Next: mise run mcp-inspector\n'
