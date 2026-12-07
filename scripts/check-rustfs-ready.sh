#!/usr/bin/env bash
# Exit 0 when the local RustFS container answers its readiness probe.
# The endpoint returns 503 while the server initializes, so poll it.
set -e

deadline=$((SECONDS + 55))

while [ "$SECONDS" -lt "$deadline" ]; do
    if port=$(podman compose port rustfs 9000 2>/dev/null | awk -F: 'NF {print $NF}') && [ -n "$port" ]; then
        if curl -fs --connect-timeout 2 --max-time 3 -o /dev/null "http://127.0.0.1:${port}/health/ready"; then
            exit 0
        fi
    fi

    sleep 1
done

exit 1
