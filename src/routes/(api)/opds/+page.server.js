import { getPublicOrigin } from "#lib/server/public-origin.js";
import { isStorageConfigured } from "#lib/server/storage.js";

export async function load({ url, setHeaders }) {
    // The same /opds URL serves the Atom feed to KOReader and this HTML page to
    // a browser. Tell caches that the response depends on the Accept header.
    setHeaders({ Vary: "Origin, Accept" });

    return {
        origin: getPublicOrigin(url.origin),
        storageConfigured: isStorageConfigured(),
    };
}
