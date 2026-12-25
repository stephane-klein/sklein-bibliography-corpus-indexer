import * as Sentry from "@sentry/node";

import { buildRustrakInitOptions, isRustrakConfigured } from "#lib/shared/rustrak.js";

export function isRustrakServerEnabled() {
    return isRustrakConfigured(process.env.PUBLIC_RUSTRAK_DSN);
}

export function buildRustrakServerOptions({
    service,
    runtime = "node",
    dsn = process.env.PUBLIC_RUSTRAK_DSN,
    environment = process.env.PUBLIC_RUSTRAK_ENVIRONMENT,
    release = process.env.PUBLIC_GIT_HASH,
    internalUrl = process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL,
} = {}) {
    if (!isRustrakConfigured(dsn)) {
        return null;
    }

    return buildRustrakInitOptions({
        dsn,
        environment,
        release,
        internalUrl,
        service,
        runtime,
    });
}

export function initRustrakServer({ service, runtime = "node" } = {}) {
    const options = buildRustrakServerOptions({ service, runtime });

    if (!options) {
        return false;
    }

    Sentry.init(options);
    return true;
}

export function captureRustrakException(error, { tags = {}, extra } = {}) {
    if (!isRustrakServerEnabled()) {
        return;
    }

    Sentry.captureException(error, {
        tags,
        ...(extra ? { extra } : {}),
    });
}

export function flushRustrak(timeoutMs = 2000) {
    if (!isRustrakServerEnabled()) {
        return Promise.resolve(false);
    }

    return Sentry.flush(timeoutMs).catch(() => false);
}
