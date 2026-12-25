#!/usr/bin/env bash
# Exit 0 when the local Rustrak container answers and its MCP server is enabled.
set -euo pipefail

cd "$(dirname "$0")/.."

token="$(cat config/rustrak/mcp-token)"
deadline=$((SECONDS + 80))
port=""

while [ "$SECONDS" -lt "$deadline" ]; do
    mapped_port="$(podman compose port rustrak 8080 2>/dev/null | awk -F: 'NF {print $NF}' || true)"
    if [ -n "$mapped_port" ] && curl -fsS --connect-timeout 2 --max-time 3 -o /dev/null "http://127.0.0.1:${mapped_port}/health/ready"; then
        port="$mapped_port"
        break
    fi
    sleep 1
done

if [ -z "$port" ]; then
    echo "Rustrak did not become ready on its mapped port." >&2
    exit 1
fi

base="http://127.0.0.1:${port}"

status="$(curl -fsS --connect-timeout 2 --max-time 5 -H "Authorization: Bearer ${token}" "${base}/api/settings/mcp")" || status=""

if ! printf '%s' "$status" | jq -e '.enabled == true' >/dev/null 2>&1; then
    status="$(curl -fsS --connect-timeout 2 --max-time 5 -X PUT -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"enabled":true}' "${base}/api/settings/mcp")" || status=""
fi

if ! printf '%s' "$status" | jq -e '.enabled == true' >/dev/null 2>&1; then
    echo "Rustrak MCP server could not be enabled." >&2
    exit 1
fi

curl -fsS --connect-timeout 2 --max-time 5 -X PATCH -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"scrub_ip_addresses":true}' "${base}/api/projects/1" >/dev/null
