import { requireUser } from "#lib/server/auth/require-user.js";
import { recordDocumentAccess } from "#lib/server/document-stats.js";
import { sql } from "#lib/server/pg.js";

// The page keeps the trailing slash of every document URL. An endpoint does not
// inherit the page option from the root layout, so it declares its own.
export const trailingSlash = "always";

// `text/plain` shows the Markdown in every browser, ready to copy or save. The
// corpus is private, so a shared cache must not keep the response.
const HEADERS = {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "private, no-store",
};

function textResponse(body, status) {
    return new Response(body, { status, headers: HEADERS });
}

export async function GET(event) {
    const authError = requireUser(event);

    if (authError) {
        return authError;
    }

    const [node] = await sql`
        SELECT content,
               slug,
               markdown_source_file IS NULL AS is_container
          FROM hierarchical_content_nodes
         WHERE nanoid = ${event.params.nanoid}
    `;

    if (!node) {
        return textResponse("Document not found\n", 404);
    }

    // A work or a part has no Markdown file of its own: its page is a table of
    // contents, and there is no source to show here.
    if (node.is_container) {
        return textResponse("This document has no Markdown source\n", 404);
    }

    await recordDocumentAccess({ nodeSlug: node.slug, channel: "markdown", userId: event.locals.user.id });

    return new Response(node.content, { headers: HEADERS });
}
