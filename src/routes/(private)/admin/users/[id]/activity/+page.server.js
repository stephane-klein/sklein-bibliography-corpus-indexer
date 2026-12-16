import { error } from "@sveltejs/kit";
import { sql } from "#lib/server/pg.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const PERIOD_DAYS = 30;

export async function load(event) {
    // The admin layout refuses non-admins on GET. The page keeps its own
    // check because the load is the page's contract.
    if (event.locals.user?.is_admin !== true) {
        throw error(403, "Forbidden");
    }

    const to = new Date();
    const from = new Date(to.getTime() - PERIOD_DAYS * DAY_MS);

    const [row] = await sql.unsafe(
        `SELECT get_admin_user_activity_page_data(
            _admin_user_id => $1::text,
            _target_user_id => $2::text,
            _from => $3::timestamptz,
            _to => $4::timestamptz
        ) AS data`,
        [event.locals.user.id, event.params.id, from, to],
    );

    if (row.data.forbidden) {
        throw error(403, "Forbidden");
    }

    if (row.data.found === false) {
        throw error(404, "Not found");
    }

    return row.data;
}
