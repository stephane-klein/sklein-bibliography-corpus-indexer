import assert from "node:assert/strict";
import test from "node:test";

import { createFixedWindowRateLimiter, createSentryTunnelHandler } from "../src/lib/server/rustrak-tunnel.js";
import {
    buildRustrakInitOptions,
    parseRustrakDsn,
    RUSTRAK_DATA_COLLECTION,
    RUSTRAK_TUNNEL_PATH,
    rustrakInternalDsn,
    scrubRustrakEvent,
    shouldCaptureRustrakStatus,
} from "../src/lib/shared/rustrak.js";

const KEY = "0123456789abcdef0123456789abcdef";
const DSN = `https://${KEY}@rustrak.sklein.internal/1`;
const INTERNAL_URL = "http://rustrak.rustrak.svc.cluster.local:8080";

function validEnvelope(dsn = DSN) {
    return `${JSON.stringify({ event_id: "a".repeat(32), sent_at: "2026-12-25T12:00:00Z", dsn })}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify({ message: "boom" })}\n`;
}

test("parses a Rustrak DSN and rejects malformed values", () => {
    assert.deepEqual(parseRustrakDsn(DSN), {
        key: KEY,
        projectId: "1",
        protocol: "https:",
        host: "rustrak.sklein.internal",
    });
    assert.equal(parseRustrakDsn(""), null);
    assert.equal(parseRustrakDsn("not-a-url"), null);
    assert.equal(parseRustrakDsn("https://key@example.test/not-a-number"), null);
});

test("builds the internal DSN with the same key and project id", () => {
    assert.equal(rustrakInternalDsn(DSN, INTERNAL_URL), `http://${KEY}@rustrak.rustrak.svc.cluster.local:8080/1`);
    assert.equal(rustrakInternalDsn(DSN, ""), DSN);
});

test("does not create init options without a valid DSN", () => {
    assert.equal(buildRustrakInitOptions({ dsn: "", environment: "production" }), null);
});

test("builds strict browser and server options", () => {
    const browser = buildRustrakInitOptions({
        dsn: DSN,
        environment: "production",
        release: "abc123",
        tunnel: RUSTRAK_TUNNEL_PATH,
        service: "webapp",
        runtime: "browser",
    });

    assert.equal(browser.dsn, DSN);
    assert.equal(browser.tunnel, RUSTRAK_TUNNEL_PATH);
    assert.equal(browser.environment, "production");
    assert.equal(browser.release, "abc123");
    assert.equal(browser.sendDefaultPii, false);
    assert.equal(browser.includeServerName, false);
    assert.deepEqual(browser.dataCollection, RUSTRAK_DATA_COLLECTION);
    assert.deepEqual(browser.initialScope.tags, { service: "webapp", runtime: "browser" });

    const server = buildRustrakInitOptions({
        dsn: DSN,
        environment: "production",
        release: "unknown",
        internalUrl: INTERNAL_URL,
        service: "worker",
        runtime: "node",
    });

    assert.equal(server.dsn, `http://${KEY}@rustrak.rustrak.svc.cluster.local:8080/1`);
    assert.equal(server.tunnel, undefined);
    assert.equal(server.release, undefined);
    assert.deepEqual(server.initialScope.tags, { service: "worker", runtime: "node" });
});

test("scrubs personal data, request bodies, headers and URL tokens", () => {
    const event = {
        user: { id: 1, email: "alice@example.test" },
        server_name: "webapp-123",
        extra: { secret: "value" },
        transaction: "/magic-login/callback?token=abc",
        request: {
            url: "https://corpus.example.test/invitations/accept/secret-token?code=123#fragment",
            cookies: { session: "secret" },
            data: { password: "secret" },
            query_string: "code=123",
            headers: { authorization: "Bearer secret" },
            env: { REMOTE_ADDR: "127.0.0.1" },
        },
        breadcrumbs: [
            { category: "console", message: "user data" },
            { category: "fetch", data: { url: "https://example.test/a?token=abc", body: "secret" } },
        ],
    };

    const scrubbed = scrubRustrakEvent(event);

    assert.equal(scrubbed.user, undefined);
    assert.equal(scrubbed.server_name, undefined);
    assert.equal(scrubbed.extra, undefined);
    assert.equal(scrubbed.transaction, "/magic-login/callback");
    assert.equal(scrubbed.request.url, "https://corpus.example.test/invitations/accept/[token]");
    assert.equal(scrubbed.request.cookies, undefined);
    assert.equal(scrubbed.request.data, undefined);
    assert.equal(scrubbed.request.query_string, undefined);
    assert.equal(scrubbed.request.headers, undefined);
    assert.equal(scrubbed.request.env, undefined);
    assert.deepEqual(scrubbed.breadcrumbs, [{ category: "fetch", data: { url: "https://example.test/a" } }]);
});

test("keeps 4xx client errors out of error tracking", () => {
    assert.equal(shouldCaptureRustrakStatus(404), false);
    assert.equal(shouldCaptureRustrakStatus(403), false);
    assert.equal(shouldCaptureRustrakStatus(500), true);
    assert.equal(shouldCaptureRustrakStatus(undefined), true);
});

test("the tunnel handler rejects requests when Rustrak is disabled", async () => {
    const handler = createSentryTunnelHandler({ dsn: "", internalUrl: INTERNAL_URL });

    const response = await handler(
        new Request("https://corpus.example.test/-/sentry-tunnel", {
            method: "POST",
            headers: { "content-type": "application/x-sentry-envelope" },
            body: validEnvelope(),
        }),
        "127.0.0.1",
    );

    assert.equal(response.status, 404);
});

test("the tunnel handler validates the content type, size and envelope DSN", async () => {
    const handler = createSentryTunnelHandler({ dsn: DSN, internalUrl: INTERNAL_URL, maxBytes: 500 });

    const wrongType = await handler(
        new Request("https://corpus.example.test/-/sentry-tunnel", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: validEnvelope(),
        }),
        "127.0.0.1",
    );
    assert.equal(wrongType.status, 415);

    const tooLarge = await handler(
        new Request("https://corpus.example.test/-/sentry-tunnel", {
            method: "POST",
            headers: { "content-type": "application/x-sentry-envelope" },
            body: "x".repeat(600),
        }),
        "127.0.0.1",
    );
    assert.equal(tooLarge.status, 413);

    const noHeader = await handler(
        new Request("https://corpus.example.test/-/sentry-tunnel", {
            method: "POST",
            headers: { "content-type": "application/x-sentry-envelope" },
            body: "not-an-envelope",
        }),
        "127.0.0.1",
    );
    assert.equal(noHeader.status, 400);

    const foreignDsn = await handler(
        new Request("https://corpus.example.test/-/sentry-tunnel", {
            method: "POST",
            headers: { "content-type": "application/x-sentry-envelope" },
            body: validEnvelope(`https://${"f".repeat(32)}@rustrak.sklein.internal/1`),
        }),
        "127.0.0.1",
    );
    assert.equal(foreignDsn.status, 403);
});

test("the tunnel handler forwards a valid envelope to the internal service", async () => {
    let forwarded = null;
    const fakeFetch = async (url, init) => {
        forwarded = { url: String(url), init };
        return new Response(null, { status: 200 });
    };
    const handler = createSentryTunnelHandler({
        dsn: DSN,
        internalUrl: INTERNAL_URL,
        fetchImpl: fakeFetch,
    });
    const body = validEnvelope();

    const response = await handler(
        new Request("https://corpus.example.test/-/sentry-tunnel", {
            method: "POST",
            headers: { "content-type": "application/x-sentry-envelope" },
            body,
        }),
        "127.0.0.1",
    );

    assert.equal(response.status, 202);
    assert.equal(
        forwarded.url,
        `http://rustrak.rustrak.svc.cluster.local:8080/api/1/envelope/?sentry_version=7&sentry_key=${KEY}&sentry_client=sklein-bibliography-corpus-indexer`,
    );
    assert.equal(forwarded.init.method, "POST");
    assert.equal(new TextDecoder().decode(forwarded.init.body), body);
});

test("the tunnel handler rate limits and turns upstream failures into 502", async () => {
    const limiter = createFixedWindowRateLimiter({ limit: 1, windowMs: 60_000 });
    const handler = createSentryTunnelHandler({
        dsn: DSN,
        internalUrl: INTERNAL_URL,
        fetchImpl: async () => new Response(null, { status: 500 }),
        rateLimiter: limiter,
    });
    const request = () =>
        new Request("https://corpus.example.test/-/sentry-tunnel", {
            method: "POST",
            headers: { "content-type": "application/x-sentry-envelope" },
            body: validEnvelope(),
        });

    assert.equal((await handler(request(), "127.0.0.1")).status, 502);
    assert.equal((await handler(request(), "127.0.0.1")).status, 429);
});
