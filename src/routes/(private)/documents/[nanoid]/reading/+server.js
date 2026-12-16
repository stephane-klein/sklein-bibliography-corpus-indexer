import { requireUser } from "#lib/server/auth/require-user.js";
import { recordDocumentReading } from "#lib/server/document-stats.js";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";

// The page keeps the trailing slash of every document URL. An endpoint does not
// inherit the page option from the root layout, so it declares its own.
export const trailingSlash = "always";

const MAX_SECONDS = 7200;

export async function POST(event) {
    const authError = requireUser(event);

    if (authError) {
        return authError;
    }

    let body;

    try {
        body = await event.request.json();
    } catch {
        return problem(400, "Invalid JSON body", event.request.url);
    }

    const seconds = body?.seconds;

    if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_SECONDS) {
        return problem(400, "Invalid reading duration", event.request.url);
    }

    const [node] = await sql`
        SELECT slug
          FROM hierarchical_content_nodes
         WHERE nanoid = ${event.params.nanoid}
    `;

    if (!node) {
        return problem(404, "Document not found", event.request.url);
    }

    await recordDocumentReading({ nodeSlug: node.slug, seconds, userId: event.locals.user.id });

    return new Response(null, { status: 204 });
}
