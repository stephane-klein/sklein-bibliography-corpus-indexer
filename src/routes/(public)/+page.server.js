import { redirect } from "@sveltejs/kit";

import { sql } from "#lib/server/pg.js";
import { homePagePath } from "#lib/shared/home-page.js";

export async function load(event) {
    if (!event.locals.user) return;

    const [row] = await sql`
        SELECT EXISTS (
            SELECT 1
            FROM mcp_access_log
            WHERE user_id = ${event.locals.user.id}
              AND success
        ) AS has_mcp_call
    `;

    if (!row.has_mcp_call) {
        throw redirect(302, "/welcome");
    }

    throw redirect(302, homePagePath(event.locals.user.home_page));
}
