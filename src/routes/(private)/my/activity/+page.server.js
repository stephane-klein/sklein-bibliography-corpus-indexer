import { redirect } from "@sveltejs/kit";
import { sql } from "#lib/server/pg.js";

export async function load(event) {
    const user = event.locals.user;

    if (!user) {
        throw redirect(303, "/login");
    }

    const [row] = await sql.unsafe(`SELECT get_my_activity_page_data(_user_id => $1::text) AS data`, [user.id]);

    return row.data;
}
