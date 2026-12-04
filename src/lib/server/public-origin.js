// The public origin of the site, used by MCP results to build absolute citation
// links. The deployment sets SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN; in dev
// the request origin is the fallback.
export function getPublicOrigin(fallback = null) {
    return normalizeOrigin(process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN) ?? normalizeOrigin(fallback);
}

export function normalizeOrigin(value) {
    if (typeof value !== "string" || value.trim() === "") {
        return null;
    }

    try {
        return new URL(value.trim()).origin;
    } catch {
        return null;
    }
}
