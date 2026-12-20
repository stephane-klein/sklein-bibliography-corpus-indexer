import { error } from "@sveltejs/kit";
import { sql } from "#lib/server/pg.js";

const NANOID_PATTERN = /^[0-9a-z]{10}$/;

// Serves the optional collection script. The layout guard does not run for a
// +server.js route, so the handler checks the session itself. script-src 'self'
// allows the browser to run this file; the body stays free of inline scripts.
export async function GET({ params, locals }) {
    if (!locals.user) {
        throw error(401, "Authentication required");
    }

    if (!NANOID_PATTERN.test(params.nanoid)) {
        throw error(404, "Script not found");
    }

    const [row] = await sql`
        SELECT body_js
          FROM collections
         WHERE nanoid = ${params.nanoid}
           AND (NOT draft OR owner_user_id = ${locals.user.id})
    `;

    if (!row || row.body_js === "") {
        throw error(404, "Script not found");
    }

    return new Response(row.body_js, {
        headers: {
            "Content-Type": "text/javascript; charset=utf-8",
            "Cache-Control": "private, max-age=0, must-revalidate",
            "X-Content-Type-Options": "nosniff",
        },
    });
}
