import { error } from "@sveltejs/kit";
import { sql } from "#lib/server/pg.js";

const PERIODS = [7, 30, 90];
const DAY_MS = 24 * 60 * 60 * 1000;

function parsePeriod(raw) {
    const days = Number.parseInt(raw ?? "30", 10);
    return PERIODS.includes(days) ? days : 30;
}

export async function load(event) {
    // The admin layout refuses non-admins on GET. The page keeps its own
    // check because the load is the page's contract.
    if (event.locals.user?.is_admin !== true) {
        throw error(403, "Forbidden");
    }

    const period = parsePeriod(event.url.searchParams.get("days"));
    const to = new Date();
    const from = new Date(to.getTime() - period * DAY_MS);

    const [row] = await sql.unsafe(
        `SELECT get_admin_activity_page_data(
            _admin_user_id => $1::text,
            _from => $2::timestamptz,
            _to => $3::timestamptz
        ) AS data`,
        [event.locals.user.id, from, to],
    );

    if (row.data.forbidden) {
        throw error(403, "Forbidden");
    }

    return {
        ...row.data,
        period,
        periods: PERIODS,
    };
}
