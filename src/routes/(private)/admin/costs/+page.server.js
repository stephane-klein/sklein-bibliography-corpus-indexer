import { error } from "@sveltejs/kit";

import { sql } from "#lib/server/pg.js";

const PAGE_SIZE = 50;

function parsePage(raw) {
    const page = Number.parseInt(raw ?? "1", 10);

    return Number.isInteger(page) && page > 0 ? page : 1;
}

export async function load(event) {
    // The admin layout refuses non-admins on GET. The page keeps its own
    // check because the load is the page's contract.
    if (event.locals.user?.is_admin !== true) {
        throw error(403, "Forbidden");
    }

    const page = parsePage(event.url.searchParams.get("page"));
    const offset = (page - 1) * PAGE_SIZE;
    const [row] = await sql.unsafe(
        `SELECT get_costs_page_data(
            _limit => $1::int,
            _offset => $2::int
        ) AS data`,
        [PAGE_SIZE, offset],
    );
    const total = Number(row.data.lines_total ?? 0);

    return {
        ...row.data,
        page,
        pageSize: PAGE_SIZE,
        totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    };
}
