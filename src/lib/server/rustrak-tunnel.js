import { parseRustrakDsn, rustrakInternalBaseUrl } from "#lib/shared/rustrak.js";

const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 5000;

export function createFixedWindowRateLimiter({ limit = 120, windowMs = 60_000, now = Date.now } = {}) {
    const buckets = new Map();

    return {
        allow(key) {
            const current = now();
            const bucket = buckets.get(key);

            if (!bucket || bucket.resetAt <= current) {
                buckets.set(key, { count: 1, resetAt: current + windowMs });
                return true;
            }

            bucket.count += 1;
            return bucket.count <= limit;
        },
        reset() {
            buckets.clear();
        },
    };
}

async function readBodyWithLimit(request, maxBytes) {
    if (!request.body) {
        return new Uint8Array(0);
    }

    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;

    while (true) {
        const { done, value } = await reader.read();

        if (done) {
            break;
        }

        total += value.byteLength;

        if (total > maxBytes) {
            await reader.cancel();
            return null;
        }

        chunks.push(value);
    }

    const body = new Uint8Array(total);
    let offset = 0;

    for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
    }

    return body;
}

function readEnvelopeDsn(body) {
    const newline = body.indexOf(10);

    if (newline <= 0) {
        return null;
    }

    try {
        const header = JSON.parse(new TextDecoder().decode(body.subarray(0, newline)));

        return typeof header.dsn === "string" ? header.dsn : null;
    } catch {
        return null;
    }
}

export function createSentryTunnelHandler({
    dsn,
    internalUrl,
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    rateLimiter = createFixedWindowRateLimiter(),
} = {}) {
    const parsed = parseRustrakDsn(dsn);
    const baseUrl = parsed ? rustrakInternalBaseUrl(dsn, internalUrl) : "";

    return async function handleSentryTunnelRequest(request, clientAddress = "unknown") {
        if (!parsed || !baseUrl) {
            return new Response(null, { status: 404 });
        }

        if (request.method !== "POST") {
            return new Response(null, { status: 405 });
        }

        if (!rateLimiter.allow(clientAddress)) {
            return new Response(null, { status: 429 });
        }

        const contentType = request.headers.get("content-type") ?? "";

        if (!contentType.toLowerCase().startsWith("application/x-sentry-envelope")) {
            return new Response(null, { status: 415 });
        }

        const body = await readBodyWithLimit(request, maxBytes);

        if (!body) {
            return new Response(null, { status: 413 });
        }

        const envelopeDsn = readEnvelopeDsn(body);
        const envelopeParsed = parseRustrakDsn(envelopeDsn);

        if (!envelopeParsed) {
            return new Response(null, { status: 400 });
        }

        if (envelopeParsed.key !== parsed.key || envelopeParsed.projectId !== parsed.projectId) {
            return new Response(null, { status: 403 });
        }

        const target = new URL(`/api/${parsed.projectId}/envelope/`, baseUrl);
        target.searchParams.set("sentry_version", "7");
        target.searchParams.set("sentry_key", parsed.key);
        target.searchParams.set("sentry_client", "sklein-bibliography-corpus-indexer");

        const headers = {
            "content-type": "application/x-sentry-envelope",
        };
        const contentEncoding = request.headers.get("content-encoding");

        if (contentEncoding) {
            headers["content-encoding"] = contentEncoding;
        }

        try {
            const response = await fetchImpl(target, {
                method: "POST",
                headers,
                body,
                signal: AbortSignal.timeout(timeoutMs),
            });

            return new Response(null, { status: response.ok ? 202 : 502 });
        } catch {
            return new Response(null, { status: 502 });
        }
    };
}
