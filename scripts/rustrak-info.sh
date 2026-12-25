#!/usr/bin/env bash
# Print the local Rustrak dashboard URL, dummy account, MCP endpoint and token.
set -euo pipefail

cd "$(dirname "$0")/.."

status="$(pitchfork status rustrak --json 2>/dev/null | jq -r '.status // empty' 2>/dev/null || true)"
proxy_url="$(pitchfork list --json --project 2>/dev/null | jq -r '.[] | select(.name == "rustrak") | .proxy_url // empty' 2>/dev/null | head -1 || true)"
port="$(podman compose port rustrak 8080 2>/dev/null | awk -F: 'NF {print $NF}' || true)"
base="${proxy_url:-http://127.0.0.1:${port:-18080}}"
token="$(cat config/rustrak/mcp-token 2>/dev/null || true)"

printf 'Status:    %s\n' "${status:-unknown}"
printf 'Dashboard: %s\n' "$base"
printf 'Login:     alice@example.com / password123\n'
printf 'MCP URL:   %s/mcp\n' "${base%/}"
printf 'Token:     %s\n' "${token:-missing (config/rustrak/mcp-token)}"

if [ "$status" != "running" ]; then
    printf 'Start it with: pitchfork start rustrak\n'
fi
