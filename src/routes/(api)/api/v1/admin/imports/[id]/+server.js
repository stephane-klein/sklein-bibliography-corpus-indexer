import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminToken } from "../../_helpers.js";

export async function GET(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const { id } = event.params;

    if (!/^[1-9][0-9]*$/.test(id)) {
        return problem(404, "Import not found", event.request.url);
    }

    const [row] = await sql.unsafe(
        `SELECT get_import_page_data(
            _import_id => $1::bigint
        ) AS data`,
        [id],
    );

    if (!row.data) {
        return problem(404, "Import not found", event.request.url);
    }

    return Response.json({
        data: row.data,
        _links: {
            self: { href: `/api/v1/admin/imports/${id}` },
            imports: { href: "/api/v1/admin/imports" },
        },
    });
}
