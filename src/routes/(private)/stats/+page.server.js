import { redirect } from "@sveltejs/kit";
import { sql } from "#lib/server/pg.js";
import { readPublicLaunchDate } from "#lib/server/site-launch-date.js";

const PERIODS = [7, 30, 90];

function parsePeriod(raw) {
    const days = Number.parseInt(raw ?? "30", 10);
    return PERIODS.includes(days) ? days : 30;
}

export async function load(event) {
    const user = event.locals.user;

    if (!user) {
        throw redirect(303, "/login");
    }

    const period = parsePeriod(event.url.searchParams.get("days"));
    const [row] = await sql.unsafe("SELECT get_stats_page_data(_days => $1::int) AS data", [period]);

    return {
        ...row.data,
        period,
        periods: PERIODS,
        launchDate: readPublicLaunchDate(),
    };
}
