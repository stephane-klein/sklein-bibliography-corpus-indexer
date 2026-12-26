import { error, redirect } from "@sveltejs/kit";

import { sql } from "#lib/server/pg.js";
import { IMPORTS_PAGE_SIZE, importsTotalPages, parseImportsPage } from "./_components/imports-page.js";

export async function load({ locals, url }) {
    if (locals.user?.is_admin !== true) {
        error(403, "Forbidden");
    }

    const page = parseImportsPage(url.searchParams.get("page"));
    const offset = (page - 1) * IMPORTS_PAGE_SIZE;
    const [row] = await sql.unsafe(
        `SELECT get_imports_page_data(
            _limit => $1::int,
            _offset => $2::int
        ) AS data`,
        [IMPORTS_PAGE_SIZE, offset],
    );
    const totalPages = importsTotalPages(row.data.total);

    if (page > totalPages) {
        redirect(302, totalPages > 1 ? `/admin/imports/?page=${totalPages}` : "/admin/imports/");
    }

    return {
        page,
        imports: {
            ...row.data,
            page,
            totalPages,
        },
    };
}
