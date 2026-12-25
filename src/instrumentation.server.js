import * as Sentry from "@sentry/sveltekit";
import { PUBLIC_GIT_HASH, PUBLIC_RUSTRAK_DSN, PUBLIC_RUSTRAK_ENVIRONMENT } from "$app/env/public";

import { buildRustrakServerOptions } from "#lib/server/rustrak.js";

const options = buildRustrakServerOptions({
    service: "webapp",
    runtime: "node",
    dsn: PUBLIC_RUSTRAK_DSN,
    environment: PUBLIC_RUSTRAK_ENVIRONMENT,
    release: PUBLIC_GIT_HASH,
    internalUrl: process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL,
});

if (options) {
    Sentry.init(options);
}
