import { requireUser } from "#lib/server/auth/require-user.js";
import { recordDocumentAccess } from "#lib/server/document-stats.js";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";

// The page keeps the trailing slash of every document URL. An endpoint does not
// inherit the page option from the root layout, so it declares its own.
export const trailingSlash = "always";

export async function POST(event) {
    const authError = requireUser(event);

    if (authError) {
        return authError;
    }

    const [node] = await sql`
        SELECT slug
          FROM hierarchical_content_nodes
         WHERE nanoid = ${event.params.nanoid}
    `;

    if (!node) {
        return problem(404, "Document not found", event.request.url);
    }

    await recordDocumentAccess({ nodeSlug: node.slug, channel: "page", userId: event.locals.user.id });

    return new Response(null, { status: 204 });
}
