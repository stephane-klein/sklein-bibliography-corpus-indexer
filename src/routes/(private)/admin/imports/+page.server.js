import { error } from "@sveltejs/kit";

import { sql } from "#lib/server/pg.js";

const PAGE_SIZE = 50;

export async function load({ locals }) {
    if (locals.user?.is_admin !== true) {
        error(403, "Forbidden");
    }

    const [row] = await sql.unsafe(
        `SELECT get_imports_page_data(
            _limit => $1::int,
            _offset => $2::int
        ) AS data`,
        [PAGE_SIZE, 0],
    );

    return { imports: row.data };
}
