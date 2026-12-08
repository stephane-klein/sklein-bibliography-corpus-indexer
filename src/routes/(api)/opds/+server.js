import { m } from "#lib/paraglide/messages.js";
import { requireOpdsUser } from "#lib/server/opds-auth.js";
import { OPDS_NAVIGATION_TYPE, buildFeed, buildNavigationEntry } from "#lib/server/opds.js";
import { getPublicOrigin } from "#lib/server/public-origin.js";

export async function GET(event) {
    const auth = await requireOpdsUser(event);

    if (auth.response) {
        return auth.response;
    }

    const origin = getPublicOrigin(event.url.origin);
    const now = new Date();

    const body = buildFeed({
        id: "urn:sklein-bibliography-corpus:opds:root",
        title: m.opds_library_title(),
        updated: now,
        selfUrl: `${origin}/opds`,
        startUrl: `${origin}/opds`,
        kind: "navigation",
        entries: [
            buildNavigationEntry({
                id: "urn:sklein-bibliography-corpus:opds:books",
                title: m.opds_books_title(),
                updated: now,
                content: m.opds_books_description(),
                href: `${origin}/opds/books`,
            }),
        ],
    });

    return new Response(body, {
        headers: {
            "Content-Type": `${OPDS_NAVIGATION_TYPE}; charset=utf-8`,
            "Cache-Control": "private, no-cache",
            // /opds also serves an HTML page to browsers. The response depends
            // on the Accept header.
            Vary: "Origin, Accept",
        },
    });
}
