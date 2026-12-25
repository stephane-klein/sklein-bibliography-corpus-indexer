import { PUBLIC_RUSTRAK_DSN } from "$app/env/public";

import { createSentryTunnelHandler } from "#lib/server/rustrak-tunnel.js";

const handleTunnelRequest = createSentryTunnelHandler({
    dsn: PUBLIC_RUSTRAK_DSN,
    internalUrl: process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL,
});

export async function POST({ request, getClientAddress }) {
    let clientAddress;

    try {
        clientAddress = getClientAddress();
    } catch {
        clientAddress = "unknown";
    }

    try {
        return await handleTunnelRequest(request, clientAddress);
    } catch {
        return new Response(null, { status: 502 });
    }
}
