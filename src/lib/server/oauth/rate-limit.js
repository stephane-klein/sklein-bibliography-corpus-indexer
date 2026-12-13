// In-process fixed-window limiter for the OAuth protocol endpoints. The
// application runs one replica because the MCP transport sessions are already
// process-local; a restart resets these counters, which is acceptable for the
// high-entropy tokens and codes below.
const buckets = new Map();
const MAX_BUCKETS = 5000;

function prune(now, windowMs) {
    for (const [key, bucket] of buckets) {
        if (now - bucket.start >= windowMs) {
            buckets.delete(key);
        }
    }
}

export function isRateLimited(key, { limit, windowMs, now = Date.now() }) {
    const bucket = buckets.get(key);

    if (!bucket || now - bucket.start >= windowMs) {
        if (buckets.size >= MAX_BUCKETS) {
            prune(now, windowMs);
        }

        buckets.set(key, { start: now, count: 1 });

        return false;
    }

    if (bucket.count >= limit) {
        return true;
    }

    buckets.set(key, { start: bucket.start, count: bucket.count + 1 });

    return false;
}

// Exposed for tests; production code never needs to clear the limiter.
export function resetRateLimits() {
    buckets.clear();
}
