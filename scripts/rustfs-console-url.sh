#!/usr/bin/env bash
# Print the RustFS console URL. When Pitchfork exposes the daemon on this
# worktree, print that private proxy URL; otherwise fall back to loopback.
set -euo pipefail

dir=$(pwd -P)
proxy_url=$(
    pitchfork proxy status --json 2>/dev/null | jq -r --arg dir "$dir" '
        [
            .projects[]? as $project
            | (
                (if $project.dir == $dir then ($project.daemons // [])[]? else empty end),
                (
                    ($project.worktrees // [])[]? as $worktree
                    | if $worktree.dir == $dir then ($worktree.daemons // [])[]? else empty end
                )
            )
            | select(.daemon == "rustfs")
            | .url
        ]
        | first // empty
    ' 2>/dev/null || true
)

if [ -n "$proxy_url" ]; then
    url="${proxy_url%/}/rustfs/console/"
else
    port=$(podman compose port rustfs 9001 2>/dev/null | awk -F: 'NF {print $NF}')

    if [ -z "$port" ]; then
        echo "RustFS console is not running" >&2
        exit 1
    fi

    url="http://127.0.0.1:${port}/rustfs/console/"
fi

login="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY:-sklein-corpus}"
password="${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY:-change-me-rustfs-dev-secret}"

echo "$url"
echo "Login: $login"
echo "Password: $password"
