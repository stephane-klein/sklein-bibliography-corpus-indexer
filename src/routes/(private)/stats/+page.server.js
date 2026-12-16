import { redirect } from "@sveltejs/kit";
import { sql } from "#lib/server/pg.js";

export async function load(event) {
    const user = event.locals.user;

    if (!user) {
        throw redirect(303, "/login");
    }

    const [row] = await sql`SELECT get_stats_page_data() AS data`;

    return row.data;
}
