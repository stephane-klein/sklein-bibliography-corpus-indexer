import { m } from "#lib/paraglide/messages.js";
import { requireOpdsUser } from "#lib/server/opds-auth.js";
import { loadBooksPage } from "#lib/server/opds-books.js";
import {
    OPDS_ACQUISITION_TYPE,
    OPDS_PAGE_SIZE,
    booksPageUrl,
    buildBookEntry,
    buildFeed,
    latestUpdate,
    parsePage,
} from "#lib/server/opds.js";
import { getPublicOrigin } from "#lib/server/public-origin.js";

export async function GET(event) {
    const auth = await requireOpdsUser(event);

    if (auth.response) {
        return auth.response;
    }

    const page = parsePage(event.url.searchParams.get("page"));
    const rows = await loadBooksPage({
        offset: (page - 1) * OPDS_PAGE_SIZE,
        limit: OPDS_PAGE_SIZE,
    });
    const hasNext = rows.length > OPDS_PAGE_SIZE;
    const books = rows.slice(0, OPDS_PAGE_SIZE);
    const origin = getPublicOrigin(event.url.origin);

    const body = buildFeed({
        id: `urn:sklein-bibliography-corpus:opds:books:${page}`,
        title: m.opds_books_title(),
        updated: latestUpdate(books),
        selfUrl: booksPageUrl(origin, page),
        startUrl: `${origin}/opds`,
        nextUrl: hasNext ? booksPageUrl(origin, page + 1) : null,
        kind: "acquisition",
        entries: books.map((book) => buildBookEntry({ book, origin })),
    });

    return new Response(body, {
        headers: {
            "Content-Type": `${OPDS_ACQUISITION_TYPE}; charset=utf-8`,
            "Cache-Control": "private, no-cache",
            Vary: "Origin, Accept",
        },
    });
}
