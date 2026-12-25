import { error } from "@sveltejs/kit";

import { sql } from "#lib/server/pg.js";

const IMPORT_ID = /^[1-9][0-9]*$/;

export async function load({ params, locals }) {
    if (locals.user?.is_admin !== true) {
        error(403, "Forbidden");
    }

    if (!IMPORT_ID.test(params.id)) {
        error(404, "Import not found");
    }

    const [row] = await sql.unsafe(
        `SELECT get_import_page_data(
            _import_id => $1::bigint
        ) AS data`,
        [params.id],
    );

    return { importId: params.id, initialImport: row.data };
}
