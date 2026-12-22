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
    echo "${proxy_url%/}/rustfs/console/"
    exit 0
fi

port=$(podman compose port rustfs 9001 2>/dev/null | awk -F: 'NF {print $NF}')

if [ -z "$port" ]; then
    echo "RustFS console is not running" >&2
    exit 1
fi

echo "http://127.0.0.1:${port}/rustfs/console/"
